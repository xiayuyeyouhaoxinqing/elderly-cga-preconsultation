"""沿用三个 Agent 的单轮 Runner 执行门诊候选采集任务。"""
import asyncio
import logging

from medagent.providers import create_chat_model

from app.configs.app_config import get_app_config
from app.managers.assessment_loader import AssessmentQuestionLoader
from app.managers.dialog_history_manager import DialogHistoryManager
from app.managers.extraction_result_writer import ExtractionResultWriter
from app.models import base as model_base
from app.schemas.events import AgentErrorEvent
from app.services import outpatient_ai_service as outpatient
from app.services.assessment_progress_service import complete_assessment_session
from app.utils.redis_client import get_redis
from app.workers.dialog_agent_runner import DialogAgentRunner
from app.workers.event_publisher import DialogEventPublisher
from app.workers.extraction_agent_runner import ExtractionAgentRunner
from app.workers.schedule_agent_runner import ScheduleAgentRunner

logger = logging.getLogger(__name__)


async def _run(agent, session_no, patient_info, config, model):
    redis = get_redis()
    loader = AssessmentQuestionLoader(bound_versions=config["bound_versions"])
    source = {"source_message_id": config["source_message_id"]}
    if agent == "dialog":
        runner = DialogAgentRunner(session_id=session_no, patient_info=patient_info,
                                   scale_codes=config["scale_codes"], model=model, redis_client=redis)
        runner.loader = loader
        runner.candidate_only = True
        return await runner.run(**source)
    workers = {
        "loader": loader, "history_manager": DialogHistoryManager(), "redis_client": redis,
        "publisher_factory": DialogEventPublisher, "model": model,
    }
    if agent == "schedule":
        runner = ScheduleAgentRunner(**workers)
        return await runner.run(session_no, scale_codes=config["scale_codes"], patient_info=patient_info, **source)
    runner = ExtractionAgentRunner(writer_factory=ExtractionResultWriter, **workers)
    result = await runner.run(session_no, scale_codes=config["scale_codes"], **source)
    if result.get("assessment_completed"):
        with model_base.SessionLocal() as db:
            complete_assessment_session(db, session_no)
    return result


def run_work(session_no, work_id, attempt):
    work = outpatient.claim_work(session_no, work_id, attempt)
    if work is None:
        return
    agent, patient_info, config = work
    error_code = None
    try:
        model_config = get_app_config().get_agent_model_config(f"{agent}_agent")
        if model_config is None:
            error_code = "AI_MODEL_UNCONFIGURED"
        else:
            result = asyncio.run(_run(agent, session_no, patient_info, config, create_chat_model(model_config)))
            if result.get("status") in {"failed", "already_running", "manual_intervention"}:
                error_code = "AI_WORK_FAILED"
    except Exception as exc:
        logger.warning("Outpatient AI job %s failed (%s)", work_id, type(exc).__name__)
        error_code = "AI_WORK_FAILED"
    outpatient.finish_work(session_no, work_id, attempt, error_code)
    if error_code:
        try:
            DialogEventPublisher(session_no, get_redis()).publish(AgentErrorEvent(
                session_id=session_no, task_id=config["task_id"], agent_name=f"{agent}_agent",
                error_code=error_code, message="AI 暂不可用，可重试或使用传统问卷", retrying=False,
            ))
        except Exception:
            logger.warning("Outpatient AI job %s could not publish its status", work_id)
