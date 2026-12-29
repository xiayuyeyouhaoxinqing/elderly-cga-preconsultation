"""AI核对快照。调用者持有绑定、答案、选项及原话锁直到请求事务结束。"""
from sqlalchemy import select
from app.models import AssessmentAnswerOption, InteractionMessage
from app.services.assessment_workflow_access import digest

def snapshot(db, answer, version_hash, session_id):
    options=list(db.scalars(select(AssessmentAnswerOption).where(
        AssessmentAnswerOption.assessment_answer_id==answer.id).order_by(AssessmentAnswerOption.id).with_for_update()))
    messages=list(db.scalars(select(InteractionMessage).where(
        InteractionMessage.interaction_session_id==session_id,
        InteractionMessage.message_no.in_(answer.source_message_ids or [])).order_by(InteractionMessage.id).with_for_update()))
    def values(row):
        return {column.key:str(getattr(row,column.key)) for column in row.__table__.columns}
    sources=[dict(message_no=m.message_no,role_type=m.role_type,turn_no=m.turn_no,content_text=m.content_text,asr_text=m.asr_text)
             for m in messages if not m.deleted and m.role_type=='患者']
    return digest(dict(answer=values(answer),options=[values(o) for o in options],
                       messages=[values(m) for m in messages],version_hash=version_hash)),sources
