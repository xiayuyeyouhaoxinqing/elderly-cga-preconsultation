"""有限本机HTTP负载；真实PG/Redis，不调用模型，不作为生产容量认证。"""

import hashlib
import json
import math
import os
import platform
import socket
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from importlib.metadata import version
from pathlib import Path
from threading import Barrier, Event, Lock, Thread
from time import monotonic, perf_counter

import httpx
import pytest
import uvicorn
from sqlalchemy import delete, func, select, text
from test_collection_path_live import data
from test_scale_release_live import command, release_context  # noqa: F401 -- 注册共享pytest fixture
from test_standard_tools_live import SAMPLES

from app.configs.app_config import get_app_config
from app.models import (
    AssessmentAnswer,
    AssessmentInstance,
    AssessmentReportRevision,
    AssessmentScore,
    AssessmentSubmission,
    CareTask,
    OperationAuditLog,
    Patient,
    PatientEncounter,
    base,
)
from app.utils.redis_client import get_redis

pytestmark = pytest.mark.skipif(
    os.getenv("TEST_WEEK2_LIVE_SERVICES") != "1" or os.getenv("TEST_TRADITIONAL_HTTP_LOAD") != "1",
    reason="需显式开启本机隔离服务及有限HTTP负载两个开关",
)


class Measurements:
    """只记录操作名、状态和延迟，不保留身份、Cookie或响应正文。"""

    def __init__(self):
        self.rows = []
        self.lock = Lock()

    def request(self, client, name, method, route, *, expected=200, **kwargs):
        start = perf_counter()
        status = "client_error"
        try:
            response = client.request(method, route, **kwargs)
            status = str(response.status_code)
        except httpx.HTTPError:
            status = "transport_error"
            raise
        finally:
            with self.lock:
                self.rows.append((name, status, (perf_counter() - start) * 1000))
        assert response.status_code == expected, f"{name}: HTTP {response.status_code}"
        return response

    def summary(self):
        grouped = defaultdict(list)
        for name, _, elapsed in self.rows:
            grouped[name].append(elapsed)
        return {
            "requests": len(self.rows),
            "statuses": dict(Counter(status for _, status, _ in self.rows)),
            "operations": {
                name: {
                    "count": len(values),
                    "p50_ms": round(sorted(values)[math.ceil(len(values) * 0.5) - 1], 2),
                    "p95_ms": round(sorted(values)[math.ceil(len(values) * 0.95) - 1], 2),
                    "max_ms": round(max(values), 2),
                }
                for name, values in sorted(grouped.items())
            },
        }


@pytest.fixture(autouse=True)
def isolated_load_guard():
    """在发布fixture写入任何对象或会话之前检查专用测试环境。"""
    cfg = get_app_config()
    assert cfg.database.host == "127.0.0.1" and cfg.database.db.startswith("cga_week2_test_http_")
    assert cfg.redis.host == "127.0.0.1" and cfg.redis.port != 6379
    assert not cfg.security.staff_session_secure, "测试HTTP仅允许隔离环境非Secure会话"


@pytest.fixture
def load_context(release_context, concurrency):  # noqa: F811 -- pytest按名称注入共享fixture
    client, prefix, accounts, headers = release_context
    cfg = get_app_config()
    patient_ids, task_ids, actors = [], [], []
    bound = socket.socket()
    server = thread = None
    try:
        # 沿用完整发布接口；工程合成内容不表示院方临床发布。
        scales = []
        for code in ("b13", "b21"):
            source = (
                Path(__file__).resolve().parents[3]
                / f"frontend/public/scale-templates/wst888/{code}.json"
            )
            payload = json.loads(source.read_text(encoding="utf8"))
            payload["scale_code"] = prefix + code
            draft = data(client.post("/api/scale-releases", json=payload, headers=headers["C"]))
            route = f"/api/scale-releases/{draft['id']}"
            pending = data(
                client.post(route + "/submit", json=command(draft), headers=headers["C"])
            )
            data(
                client.post(
                    route + "/publish",
                    headers=headers["D"],
                    json=command(pending, clinical_source_confirmed=True),
                )
            )
            scales.append(draft["scale_id"])
        # 每个客户端不同患者、就诊、任务，避免把单个就诊锁队列误作多任务吞吐。
        for index in range(concurrency + 1):
            with base.SessionLocal() as db:
                patient = Patient(patient_no=f"{prefix}L{index}", patient_name="HTTP负载合成病例")
                db.add(patient)
                db.flush()
                patient_ids.append(patient.id)
                encounter = PatientEncounter(
                    encounter_no=f"{prefix}L{index}",
                    patient_id=patient.id,
                    admission_time=datetime.now(UTC),
                    encounter_status="在院",
                )
                db.add(encounter)
                db.flush()
                encounter_id = encounter.id
                db.commit()
            task = data(
                client.post(
                    "/api/tasks",
                    headers=headers["N"],
                    json={
                        "patient_id": patient.id,
                        "encounter_id": encounter_id,
                        "scale_ids": scales,
                        "collection_mode": "traditional_form",
                    },
                )
            )["task_id"]
            task_ids.append(int(task))

        bound.bind(("127.0.0.1", 0))
        address = f"http://127.0.0.1:{bound.getsockname()[1]}"
        # release_context已初始化真实应用运行时；不重复初始化全局DB/Redis。
        server = uvicorn.Server(
            uvicorn.Config(client.app, lifespan="off", log_level="error", access_log=False)
        )
        thread = Thread(target=server.run, kwargs={"sockets": [bound]}, daemon=True)
        thread.start()
        deadline = monotonic() + 8
        while not server.started and thread.is_alive() and monotonic() < deadline:
            Event().wait(0.01)
        assert server.started, "测试HTTP服务未启动"
        for _ in range(concurrency):
            actor = httpx.Client(base_url=address, timeout=10, trust_env=False)
            actors.append(actor)
            data(
                actor.post(
                    "/api/auth/staff/login",
                    json={"staff_no": prefix + "N", "password": "release-synthetic-only"},
                )
            )
        tokens = {actor.cookies.get(cfg.security.staff_session_cookie) for actor in actors}
        assert None not in tokens and len(tokens) == concurrency
        yield {
            "client": client,
            "actors": actors,
            "tasks": task_ids,
            "address": address,
            "headers": headers,
            "accounts": accounts,
        }
    finally:
        logout_errors = []
        for actor in actors:
            try:
                if actor.post("/api/auth/staff/logout").status_code != 200:
                    logout_errors.append("logout_status")
            except httpx.HTTPError:
                logout_errors.append("logout_transport")
            finally:
                actor.close()
        if server:
            server.should_exit = True
        if thread:
            thread.join(timeout=12)
        bound.close()
        with base.SessionLocal() as db:
            # 只按本fixture实际创建的ID清理；外键级联清理提交、答案和得分。
            owned = list(
                db.scalars(select(CareTask.id).where(CareTask.patient_id.in_(patient_ids)))
            )
            db.execute(
                delete(AssessmentReportRevision).where(AssessmentReportRevision.task_id.in_(owned))
            )
            db.execute(delete(AssessmentInstance).where(AssessmentInstance.task_id.in_(owned)))
            db.execute(delete(CareTask).where(CareTask.id.in_(owned)))
            db.execute(delete(PatientEncounter).where(PatientEncounter.patient_id.in_(patient_ids)))
            db.execute(delete(Patient).where(Patient.id.in_(patient_ids)))
            db.execute(
                delete(OperationAuditLog).where(
                    OperationAuditLog.operator_id.in_(accounts.values())
                )
            )
            db.commit()
            assert (
                db.scalar(
                    select(func.count()).select_from(Patient).where(Patient.id.in_(patient_ids))
                )
                == 0
            )
            assert (
                db.scalar(select(func.count()).select_from(CareTask).where(CareTask.id.in_(owned)))
                == 0
            )
        assert not thread or not thread.is_alive(), "本次HTTP服务未退出"
        assert not logout_errors, "本次部分登录会话未完成退出"


@pytest.mark.parametrize("concurrency", [1, 8, 16])
def test_traditional_http_load_keeps_results_and_idempotency(load_context, concurrency, tmp_path):
    s = load_context
    measured, health = Measurements(), Measurements()
    start = Barrier(concurrency + 1, timeout=10)
    stop = Event()
    observer_errors = []
    raw = {"b13": {f"q{i}": "s0" for i in range(1, 9)}, "b21": SAMPLES["b21"][0]}

    def observe():
        try:
            with httpx.Client(base_url=s["address"], timeout=10, trust_env=False) as probe:
                while not stop.is_set():
                    assert health.request(probe, "health", "GET", "/health").json() == {
                        "status": "ok"
                    }
                    stop.wait(0.1)
        except (httpx.HTTPError, AssertionError, ValueError) as exc:
            observer_errors.append(type(exc).__name__)

    def collect(index):
        actor, task = s["actors"][index], s["tasks"][index]
        start.wait()
        path = f"/api/tasks/{task}"
        tools = data(measured.request(actor, "tools", "GET", path + "/standard-tools"))
        ids = {}
        for tool in tools:
            body = {
                "expected_version_hash": tool["version_hash"],
                "expected_submission_id": None,
                "answers": raw[tool["tool"]],
            }
            route = path + f"/standard-tools/{tool['instance_id']}"
            saved = data(measured.request(actor, "collect", "POST", route, json=body))
            repeated = data(measured.request(actor, "replay", "POST", route, json=body))
            assert saved["latest_submission_id"] == repeated["latest_submission_id"]
            assert saved["total_score"] == (0 if tool["tool"] == "b13" else None)
            ids[tool["instance_id"]] = saved["latest_submission_id"]
        results = data(measured.request(actor, "results", "GET", path + "/tool-results"))
        assert {r["instance_id"]: r["submission_id"] for r in results} == ids
        assert all(a["value_source"] == "nurse" for row in results for a in row["answers"])
        report = data(
            measured.request(
                actor,
                "freeze",
                "POST",
                f"/api/report-versions/task/{task}",
                json={"limitations": "合成HTTP负载基线，非临床报告"},
            )
        )
        reread = data(
            measured.request(actor, "report", "GET", f"/api/report-versions/{report['id']}")
        )
        assert report == reread and report["state"] == "draft"
        assert sorted(
            row["total_score"]
            for row in report["report"]["scales"]
            if row["total_score"] is not None
        ) == [0]
        assert sum(row["total_score"] is None for row in report["report"]["scales"]) == 1
        return ids

    observer = Thread(target=observe, daemon=True)
    observer.start()
    began = perf_counter()
    try:
        with ThreadPoolExecutor(max_workers=concurrency) as pool:
            futures = [pool.submit(collect, i) for i in range(concurrency)]
            start.wait()
            submissions = [future.result(timeout=90) for future in futures]
        elapsed = perf_counter() - began
        # 所有客户端同时重放同一个初始快照：只允许一份正式采集。
        actor, task = s["actors"][0], s["tasks"][-1]
        tool = data(actor.get(f"/api/tasks/{task}/standard-tools"))[0]
        route = f"/api/tasks/{task}/standard-tools/{tool['instance_id']}"
        body = {
            "expected_version_hash": tool["version_hash"],
            "expected_submission_id": None,
            "answers": raw[tool["tool"]],
        }
        barrier = Barrier(concurrency, timeout=10)

        def duplicate(actor):
            barrier.wait()
            return data(measured.request(actor, "same_snapshot_burst", "POST", route, json=body))[
                "latest_submission_id"
            ]

        with ThreadPoolExecutor(max_workers=concurrency) as pool:
            repeated_ids = list(pool.map(duplicate, s["actors"]))
        assert len(set(repeated_ids)) == 1
        with httpx.Client(base_url=s["address"], timeout=10, trust_env=False) as outsider:
            measured.request(
                outsider, "anonymous", "GET", f"/api/tasks/{task}/tool-results", expected=401
            )
            measured.request(
                outsider,
                "config_role",
                "GET",
                f"/api/tasks/{task}/tool-results",
                expected=403,
                headers=s["headers"]["C"],
            )
    finally:
        stop.set()
        observer.join(timeout=12)
    assert not observer.is_alive() and not observer_errors
    with base.SessionLocal() as db:
        instance_ids = select(AssessmentInstance.id).where(
            AssessmentInstance.task_id.in_(s["tasks"])
        )
        actual = list(
            db.scalars(
                select(AssessmentSubmission).where(
                    AssessmentSubmission.assessment_instance_id.in_(instance_ids)
                )
            )
        )
        expected_ids = {v for row in submissions for v in row.values()} | set(repeated_ids)
        assert {row.id for row in actual} == expected_ids
        assert len(actual) == concurrency * 2 + 1
        assert all(
            row.submission_type == "nurse_independent" and row.submitter_id == s["accounts"]["N"]
            for row in actual
        )
        scores = list(
            db.scalars(
                select(AssessmentScore).where(AssessmentScore.submission_id.in_(expected_ids))
            )
        )
        assert len(scores) == len(actual)
        expected_answers = sum(row.answered_question_count for row in actual)
        assert (
            db.scalar(
                select(func.count())
                .select_from(AssessmentAnswer)
                .where(AssessmentAnswer.submission_id.in_(expected_ids))
            )
            == expected_answers
        )
        states = list(
            db.scalars(select(CareTask.task_status).where(CareTask.id.in_(s["tasks"][:-1])))
        )
        assert states == ["pending_review"] * concurrency
        postgres_version = db.scalar(text("SHOW server_version"))

    summary = measured.summary()
    summary.update(
        concurrency=concurrency,
        mixed_phase_seconds=round(elapsed, 3),
        mixed_requests=concurrency * 8,
        mixed_requests_per_second=round(concurrency * 8 / elapsed, 2),
        health=health.summary(),
        submissions=len(actual),
        answers=expected_answers,
        source="真实本机TCP HTTP + PostgreSQL/Redis；合成病例；单API进程",
        python=platform.python_version(),
        test_source_sha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        measured_at_utc=datetime.now(UTC).isoformat(),
        system=platform.system(),
        logical_cpus=os.cpu_count(),
        runtime_versions={
            "postgresql": postgres_version,
            "redis": get_redis().client.info("server")["redis_version"],
            **{name: version(name) for name in ("uvicorn", "httpx", "fastapi", "sqlalchemy")},
        },
        database_pool={
            "size": get_app_config().database.pool_size,
            "max_overflow": get_app_config().database.max_overflow,
        },
        scope="短时有限负载回归；不代表生产容量或临床批准",
    )
    output = Path(os.environ.get("TEST_LOAD_OUTPUT", str(tmp_path)))
    output.mkdir(parents=True, exist_ok=True)
    (output / f"traditional-load-{concurrency}.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf8"
    )
    assert summary["requests"] == concurrency * 9 + 2
    assert summary["statuses"] == {"200": concurrency * 9, "401": 1, "403": 1}
    assert all(
        v["p95_ms"] <= 5000 for v in summary["operations"].values()
    ), "请求p95超出预设本机冒烟预算"
    assert summary["health"]["requests"] > 0
    assert summary["health"]["operations"]["health"]["max_ms"] <= 5000, "业务负载阻塞health超过预算"
