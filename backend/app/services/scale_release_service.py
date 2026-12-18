"""固定内容量表上传、提交审核与医生发布。"""
import hashlib
import json
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from medagent.agents.service_agent.extraction_agent.types import normalize_answer_type

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import (AssessmentOption, AssessmentQuestion, AssessmentRule, AssessmentScale,
                        AssessmentScaleVersion, AssessmentSection, AssessmentScaleReleaseEvent)
from app.schemas.scale_release import ScaleUpload, ScaleReleaseDto, ReleaseEventDto
from app.services.staff_permissions import require_permission

MAX_UPLOAD_BYTES = 1024 * 1024


def _error(message, status=409):
    return AppError(ErrorCode.ERR_COMMON_002, message, status)


def _unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result: raise ValueError('JSON包含重复键')
        result[key] = value
    return result


def _reject_constant(value):
    raise ValueError('无效数值')


def parse_upload(raw: bytes) -> ScaleUpload:
    if len(raw) > MAX_UPLOAD_BYTES: raise _error('量表JSON不能超过1MiB', 413)
    try:
        obj = json.loads(raw.decode('utf-8-sig'), object_pairs_hook=_unique_keys, parse_constant=_reject_constant)
        return ScaleUpload.model_validate(obj)
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise _error('量表格式无效，请检查编码、必填字段、题型、唯一编码和计分区间', 422) from exc


def _hash(snapshot):
    return hashlib.sha256(json.dumps(snapshot, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def check_transition(version, staff, action):
    require_permission(staff, 'config:write' if action == 'submit' else 'scales:review')
    if action in {'return', 'publish'} and version.upload_staff_id == staff.id:
        raise _error('上传人不能审核自己的量表版本', 403)
    expected = {'submit': '草稿', 'return': '审核中', 'publish': '审核中'}
    if action not in expected or version.publish_status != expected[action]:
        raise _error('版本状态已变化，请刷新后再操作')


def _append_event(db, version, staff, action, previous, comment):
    db.add(AssessmentScaleReleaseEvent(
        scale_version_id=version.id, action=action, operator_id=staff.id,
        operator_role=staff.role_code, previous_status=previous,
        current_status=version.publish_status, content_hash=version.content_hash,
        comment=comment, creator=staff.staff_no, updator=staff.staff_no))
    db.flush()


def _version(db, version_id):
    version = db.scalar(select(AssessmentScaleVersion).join(AssessmentScale).where(
        AssessmentScaleVersion.id == version_id, AssessmentScaleVersion.deleted == 0,
        AssessmentScaleVersion.upload_staff_id.is_not(None), AssessmentScale.deleted == 0))
    if version is None: raise _error('上传版本不存在', 404)
    return version


def get_release(db, version_id, *, include_snapshot=True):
    version = _version(db, version_id)
    scale = db.get(AssessmentScale, version.scale_id)
    events = list(db.scalars(select(AssessmentScaleReleaseEvent).where(
        AssessmentScaleReleaseEvent.scale_version_id == version.id).order_by(AssessmentScaleReleaseEvent.id)))
    if not events: raise _error('版本审计记录缺失，禁止继续操作')
    return ScaleReleaseDto(
        id=version.id, scale_id=scale.id, scale_code=scale.scale_code, name=scale.scale_name,
        version_code=version.version_code, status=version.publish_status,
        content_hash=version.content_hash, upload_staff_id=version.upload_staff_id,
        latest_event_id=events[-1].id, source=str(version.scale_snapshot.get('source', '')),
        snapshot=version.scale_snapshot if include_snapshot else None,
        events=[ReleaseEventDto(id=e.id, action=e.action, operator=e.creator or str(e.operator_id),
            operator_role=e.operator_role, comment=e.comment, created_at=e.create_time) for e in events])


def list_releases(db, *, before_id=None, limit=50):
    query = select(AssessmentScaleVersion.id).join(AssessmentScale).where(
        AssessmentScaleVersion.upload_staff_id.is_not(None), AssessmentScaleVersion.deleted == 0,
        AssessmentScale.deleted == 0)
    if before_id is not None: query = query.where(AssessmentScaleVersion.id < before_id)
    ids = list(db.scalars(query.order_by(AssessmentScaleVersion.id.desc()).limit(limit)))
    return [get_release(db, ident, include_snapshot=False) for ident in ids]


def upload_scale(db, staff, data: ScaleUpload):
    require_permission(staff, 'config:write')
    snapshot = data.model_dump(mode='json')
    content_hash = _hash(snapshot)
    lock_key = int.from_bytes(hashlib.sha256(data.scale_code.encode()).digest()[:4], 'big', signed=True)
    db.execute(select(func.pg_advisory_xact_lock(867, lock_key)))
    scale = db.scalar(select(AssessmentScale).where(AssessmentScale.scale_code == data.scale_code).with_for_update())
    if scale is None:
        scale = AssessmentScale(scale_code=data.scale_code, scale_name=data.name, scale_type=data.scale_type,
            source_file=data.source, status='草稿', creator=staff.staff_no)
        db.add(scale)
        db.flush()
    elif scale.deleted or scale.scale_name != data.name or scale.scale_type != data.scale_type:
        raise _error('编码已存在，名称和类型须与原量表一致；新量表请使用新编码')
    existing = db.scalar(select(AssessmentScaleVersion).where(
        AssessmentScaleVersion.scale_id == scale.id, AssessmentScaleVersion.content_hash == content_hash))
    if existing is not None:
        if existing.deleted or existing.upload_staff_id is None: raise _error('同内容历史版本不能通过上传接管')
        result = get_release(db, existing.id)
        db.commit()
        return result
    try:
        version = AssessmentScaleVersion(scale_id=scale.id, version_code='v1-' + content_hash[:24],
            version_name=data.name, publish_status='草稿', scale_snapshot=snapshot,
            content_hash=content_hash, upload_staff_id=staff.id, creator=staff.staff_no)
        db.add(version)
        db.flush()
        _create_questions(db, staff, version, data)
        _append_event(db, version, staff, 'upload', None, '上传固定内容草稿')
        db.commit()
        return get_release(db, version.id)
    except IntegrityError as exc:
        db.rollback()
        raise _error('版本发生并发冲突，请刷新重试') from exc


def _create_questions(db, staff, version, data):
    sort_no = 0
    for index, group in enumerate(data.sections, 1):
        section = AssessmentSection(scale_version_id=version.id, section_code=group.code,
            section_name=group.name, sort_no=index, creator=staff.staff_no)
        db.add(section)
        db.flush()
        for item in group.questions:
            sort_no += 1
            value_type = {'integer':'number', 'decimal':'number', 'boolean':'boolean', 'date':'date', 'datetime':'date'}.get(item.type, 'string')
            bounds = {key: float(value) for key, value in [('min', item.minimum), ('max', item.maximum)] if value is not None}
            question = AssessmentQuestion(scale_version_id=version.id, section_id=section.id,
                question_code=item.code, question_name=item.text, original_text=item.text,
                patient_text=item.patient_text or item.text, nurse_text=item.text,
                question_type=normalize_answer_type(item.type), value_type=value_type, required=item.required,
                scored=any(o.score is not None for o in item.options), unit=item.unit,
                derived=False, value_precision=0 if item.type == 'integer' else (4 if item.type == 'decimal' else None),
                validation_rule=bounds or None, sort_no=sort_no, creator=staff.staff_no)
            db.add(question)
            db.flush()
            for oi, option in enumerate(item.options, 1):
                db.add(AssessmentOption(question_id=question.id, option_code=option.code,
                    option_label=option.label, option_value=option.code, clinical_score=option.score,
                    sort_no=oi, creator=staff.staff_no))
    for ri, rule in enumerate(data.rules, 1):
        parts = []
        if rule.minimum is not None: parts.append(f'total_score >= {rule.minimum:f}')
        if rule.maximum is not None: parts.append(f'total_score <= {rule.maximum:f}')
        db.add(AssessmentRule(scale_version_id=version.id, rule_code=rule.code, rule_type='score',
            condition_expression={'expression': ' and '.join(parts)},
            result_payload={'result':rule.result, 'risk_level':rule.risk_level}, priority=ri,
            status='启用', creator=staff.staff_no))


def transition_release(db, staff, version_id, action, command):
    version = _version(db, version_id)
    scale = db.scalar(select(AssessmentScale).where(AssessmentScale.id == version.scale_id).with_for_update())
    version = db.scalar(select(AssessmentScaleVersion).where(AssessmentScaleVersion.id == version_id)
        .with_for_update().execution_options(populate_existing=True))
    check_transition(version, staff, action)
    latest_id = db.scalar(select(func.max(AssessmentScaleReleaseEvent.id)).where(
        AssessmentScaleReleaseEvent.scale_version_id == version.id))
    if latest_id != command.expected_event_id or version.content_hash != command.expected_content_hash:
        raise _error('审核记录或内容已变化，请重新查看版本')
    if _hash(version.scale_snapshot) != version.content_hash:
        raise _error('快照校验失败，禁止发布或继续流转')
    if action == 'publish' and not command.clinical_source_confirmed:
        raise _error('请先核对完整版本及临床来源，再确认发布', 422)
    previous = version.publish_status
    version.publish_status = {'submit':'审核中', 'return':'草稿', 'publish':'已发布'}[action]
    version.updator = staff.staff_no
    if action == 'publish':
        now = datetime.now(UTC)
        for old in db.scalars(select(AssessmentScaleVersion).where(
            AssessmentScaleVersion.scale_id == scale.id, AssessmentScaleVersion.id != version.id,
            AssessmentScaleVersion.publish_status == '已发布', AssessmentScaleVersion.deleted == 0).with_for_update()):
            if old.expire_time is None or old.expire_time > now:
                old.expire_time = now
                old.updator = staff.staff_no
        version.effective_time = now
        version.expire_time = None
        scale.status = '已发布'
        scale.updator = staff.staff_no
    _append_event(db, version, staff, action, previous, command.comment)
    db.commit()
    return get_release(db, version.id)
