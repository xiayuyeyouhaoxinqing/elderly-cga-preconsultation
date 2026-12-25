'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import PatientLayout from '@/components/layout/PatientLayout';
import QuestionCard from '@/components/assessment/QuestionCard';
import { PatientIcon } from '@/components/patient/PatientIcon';
import { PatientState } from '@/components/patient/PatientState';
import { Card } from '@/components/shared/Card';
import { Button } from '@/components/shared/Button';
import { Progress } from '@/components/shared/Progress';
import { Badge } from '@/components/shared/Badge';
import { IntegrationStatus } from '@/components/shared/IntegrationStatus';
import { careRepository } from '@/lib/repositories';
import { getQuestionnaireProgress, validateQuestionnaireQuestions, patientQuestionnaireInput } from '@/lib/patient/questionnaireProgress';
import { useQuestionnaireReadingStore } from '@/lib/stores/useQuestionnaireReadingStore';
import { useVerifiedPatientTasks } from '@/lib/patient/useVerifiedPatientTasks';
import { runtimeConfig } from '@/lib/runtime/config';
import { useTaskStore } from '@/lib/stores/useTaskStore';
import { getVisibleQuestions, prototypeQuestions } from '@/lib/mock/assessment';
import type {
  AssessmentQuestion,
  AnswerSourceMap,
  PrototypeAnswerValue,
  QuestionnaireAssistanceSnapshot,
  QuestionnaireSnapshot,
} from '@/lib/types';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  CloudArrowUpIcon,
} from '@heroicons/react/24/outline';
import QuestionSpeechButton, { type ActiveQuestionSpeech } from './QuestionSpeechButton';
import '@/components/assessment/reading.css';

const EMPTY_FORM_ANSWERS: Record<string, PrototypeAnswerValue> = {};

export default function PatientFormPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const router = useRouter();
  const apiMode = runtimeConfig.dataMode === 'api';
  const { largeText, highContrast, restorePreferences, togglePreference } =
    useQuestionnaireReadingStore();
  const activeSpeechRef = useRef<ActiveQuestionSpeech | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [focusRequest, setFocusRequest] = useState<{ questionId: string } | null>(null);

  const { tasks, loading: verifying, loadError } = useVerifiedPatientTasks();
  const task = tasks.find((item) => item.id === taskId);
  const mockAnswers = useTaskStore((state) => state.formDrafts[taskId] ?? EMPTY_FORM_ANSWERS);
  const mockReview = useTaskStore((state) => state.reviews[taskId]);
  const saveFormAnswer = useTaskStore((state) => state.saveFormAnswer);
  const submitForm = useTaskStore((state) => state.submitForm);
  const updateTask = useTaskStore((state) => state.updateTask);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [currentSection, setCurrentSection] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [draftStatus, setDraftStatus] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle');
  const [submitError, setSubmitError] = useState('');
  const [questionnaire, setQuestionnaire] = useState<QuestionnaireSnapshot | null>(null);
  const [questionnaireLoading, setQuestionnaireLoading] = useState(apiMode);
  const [assistance, setAssistance] = useState<QuestionnaireAssistanceSnapshot | null>(null);
  const [assistMode, setAssistMode] = useState(false);
  const [answerSources, setAnswerSources] = useState<AnswerSourceMap>({});

  useEffect(() => {
    restorePreferences();
  }, [restorePreferences]);
  const [edits, setEdits] = useState(EMPTY_FORM_ANSWERS);
  const lastSaved = useRef(EMPTY_FORM_ANSWERS);
  const saveQueue = useRef(Promise.resolve());
  const hasTask = Boolean(task);
  const questionnaireStatus = questionnaire?.status;
  const answers = useMemo(
    () => apiMode ? { ...questionnaire?.answerValues, ...edits } : mockAnswers,
    [apiMode, edits, mockAnswers, questionnaire]
  );
  const requestInput = useMemo(
    () => patientQuestionnaireInput(questionnaire?.questions ?? [], edits, answerSources),
    [questionnaire, edits, answerSources]
  );

  useEffect(() => {
    if (!apiMode || !hasTask) return;
    const controller = new AbortController();
    void careRepository
      .getQuestionnaire(taskId, controller.signal)
      .then((snapshot) => {
        if (controller.signal.aborted) return;
        setQuestionnaire(snapshot);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setSubmitError(error instanceof Error ? error.message : '问卷加载失败，请重试');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setQuestionnaireLoading(false);
      });
    return () => controller.abort();
  }, [apiMode, hasTask, taskId, task?.taskStatus]);

  const writable = questionnaireStatus === 'not_started'
    || questionnaireStatus === 'in_progress' || questionnaireStatus === 'returned';

  useEffect(() => {
    if (!apiMode) return;
    const controller = new AbortController();
    void careRepository
      .getAssistanceAuthorization(taskId, controller.signal)
      .then((authorization) => {
        if (controller.signal.aborted) return;
        setAssistance({
          status: authorization.status,
          helperName: authorization.helperName ?? undefined,
          scope: authorization.scope ?? [],
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setAssistance(null);
      });
    return () => controller.abort();
  }, [apiMode, taskId]);

  useEffect(() => {
    if (!apiMode || !writable || edits === lastSaved.current || isSubmitting || leaving) return;
    let current = true;
    const timer = globalThis.setTimeout(() => {
      saveQueue.current = saveQueue.current.then(async () => {
        if (!current) return;
        try {
          await careRepository.saveQuestionnaireDraft(taskId, requestInput.answers, undefined, requestInput.answerSources);
          lastSaved.current = edits;
          if (current) { setDraftStatus('saved'); setSubmitError(''); }
        } catch (error) {
          if (current) {
            setDraftStatus('error');
            setSubmitError(error instanceof Error ? error.message : '草稿保存失败，请重试');
          }
        }
      });
    }, 600);
    return () => {
      current = false;
      globalThis.clearTimeout(timer);
    };
  }, [requestInput, apiMode, edits, isSubmitting, leaving, taskId, writable]);

  async function saveAndExit() {
    if (leaving || isSubmitting) return;
    setLeaving(true);
    setSubmitError('');
    try {
      await saveQueue.current;
      if (apiMode && writable && edits !== lastSaved.current) {
        await careRepository.saveQuestionnaireDraft(taskId, requestInput.answers, undefined, requestInput.answerSources);
        lastSaved.current = edits;
      }
      router.push(`/patient/tasks/${taskId}`);
    } catch (error) {
      setDraftStatus('error');
      setSubmitError(error instanceof Error ? error.message : '草稿保存失败，请重试');
    } finally {
      setLeaving(false);
    }
  }

  const visibleQuestions = useMemo(
    () => {
      if (apiMode) {
        return questionnaire?.questions.filter(question => !question.staffOnly && !question.collectionBlocked) ?? [];
      }
      return getVisibleQuestions(
        answers,
        task?.scaleIds ?? (task?.scaleId ? [task.scaleId] : undefined)
      );
    },
    [answers, apiMode, questionnaire, task]
  );
  const sections = useMemo(
    () =>
      visibleQuestions.reduce<Record<string, typeof prototypeQuestions>>((result, question) => {
        const name = question.sectionName ?? '其他';
        result[name] = [...(result[name] ?? []), question];
        return result;
      }, {}),
    [visibleQuestions]
  );
  const sectionNames = Object.keys(sections);
  const safeSectionIndex = Math.min(currentSection, Math.max(sectionNames.length - 1, 0));
  const currentQuestions = sections[sectionNames[safeSectionIndex]] ?? [];
  const { requiredCount, answeredCount, missingQuestions } = getQuestionnaireProgress(visibleQuestions, answers);

  useEffect(() => {
    if (!focusRequest) return;
    const target = document.getElementById(`question-${focusRequest.questionId}`);
    if (!target) return;
    const progress = progressRef.current;
    const offset = progress
      ? progress.offsetHeight + (Number.parseFloat(getComputedStyle(progress).top) || 0) + 16
      : 80;
    target.style.scrollMarginTop = `${offset}px`;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', behavior: 'auto' });
  }, [focusRequest]);

  const locateQuestion = (question: AssessmentQuestion, message: string) => {
    setCurrentSection(sectionNames.indexOf(question.sectionName ?? '其他'));
    setErrors((current) => ({ ...current, [question.id]: message }));
    setFocusRequest({ questionId: question.id });
  };

  const handleAnswer = (questionId: string, value: PrototypeAnswerValue) => {
    if (apiMode) {
      setAnswerSources((current) => ({ ...current, [questionId]: assistMode ? 'assistance' : 'self' }));
      setEdits((current) => ({ ...current, [questionId]: value }));
      setDraftStatus('saving');
      setErrors((current) => ({ ...current, [questionId]: '' }));
      return;
    }
    const nextAnswers = { ...answers, [questionId]: value };
    const nextQuestions = getVisibleQuestions(nextAnswers, task?.scaleIds ?? (task?.scaleId ? [task.scaleId] : undefined));
    const nextProgress = getQuestionnaireProgress(nextQuestions, nextAnswers);
    saveFormAnswer(taskId, questionId, value);
    if (apiMode) {
      setAnswerSources((current) => ({
        ...current,
        [questionId]: assistMode ? 'assistance' : 'self',
      }));
    }
    setErrors((current) => {
      const next = { ...current };
      delete next[questionId];
      return next;
    });
    updateTask(taskId, {
      taskStatus: 'in_progress',
      progress: { current: nextProgress.answeredCount, total: nextProgress.requiredCount },
    });
  };

  const validateSection = () => {
    const nextErrors = validateQuestionnaireQuestions(currentQuestions, answers);
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const nextSection = () => {
    if (!validateSection()) return;
    setCurrentSection((value) => Math.min(value + 1, sectionNames.length - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const previousSection = () => {
    setCurrentSection((value) => Math.max(value - 1, 0));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submit = async () => {
    if (leaving || isSubmitting || (apiMode && !writable)) return;
    const submissionErrors = validateQuestionnaireQuestions(visibleQuestions, answers);
    setErrors(submissionErrors);
    const firstInvalid = visibleQuestions.find((question) => submissionErrors[question.id]);
    if (firstInvalid) {
      locateQuestion(firstInvalid, submissionErrors[firstInvalid.id]);
      return;
    }
    setIsSubmitting(true);
    setSubmitError('');
    try {
      await saveQueue.current;
      await careRepository.submitQuestionnaire(taskId, apiMode ? requestInput.answers : answers, undefined, apiMode ? requestInput.answerSources : undefined);
      if (apiMode) {
        lastSaved.current = edits;
        setQuestionnaire((current) => current && { ...current, status: 'submitted' });
        updateTask(taskId, { taskStatus: 'pending_review' });
      } else {
        submitForm(taskId, requiredCount);
      }
      if (task?.consentRequired) {
        updateTask(taskId, { taskStatus: 'in_progress' });
      }
      const nextPath = task?.consentRequired
        ? `/patient/consent/${taskId}`
        : `/patient/complete/${taskId}`;
      router.push(nextPath);
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : '问卷提交失败，请重试'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (verifying || (hasTask && questionnaireLoading)) {
    return (
      <PatientLayout title="传统问卷评估" showBack>
        <div className="p-[18px]">
          <PatientState kind="loading" title="正在加载量表" description="读取本次评估的题目和已保存答案。" />
        </div>
      </PatientLayout>
    );
  }

  if (!task || (apiMode && !questionnaire)) {
    return (
      <PatientLayout title="传统问卷" showBack>
        <div className="p-[18px]">
          <PatientState
            kind="empty-tasks"
            title={loadError || submitError ? '问卷加载失败' : '任务不存在'}
            description={loadError || submitError || '请返回任务中心查看最新护理任务。'}
          />
        </div>
      </PatientLayout>
    );
  }

  if (
    apiMode &&
    questionnaire &&
    (questionnaire.status === 'submitted' || questionnaire.status === 'confirmed')
  ) {
    return (
      <PatientLayout title="传统问卷评估" showBack onBack={() => router.push(`/patient/tasks/${taskId}`)}>
        <div className="p-[18px]">
          <Card padding="lg" className="patient-card text-center">
            <CheckCircleIcon className="w-10 h-10 mx-auto text-primary mb-3" />
            <p className="font-medium">
              {questionnaire.status === 'confirmed'
                ? '问卷结果已由护士确认'
                : '问卷已提交，等待护士复核'}
            </p>
            <Button className="mt-5 w-full" onClick={() => router.push(`/patient/tasks/${taskId}`)}>
              返回任务详情
            </Button>
          </Card>
        </div>
      </PatientLayout>
    );
  }

  const returned = apiMode ? questionnaireStatus === 'returned' : mockReview?.status === 'returned';
  if (apiMode && questionnaire && visibleQuestions.length === 0) {
    return <PatientLayout title="评估安排" showBack><div className="p-5">
      <p className="rounded-2xl border border-border bg-surface p-5 text-lg">当前没有需要您填写的题目，请联系医院职工确认后续安排。</p>
    </div></PatientLayout>;
  }
  const returnReason = apiMode ? questionnaire?.returnReason : mockReview?.returnReason;
  return (
    <PatientLayout title="传统问卷评估" showBack onBack={() => void saveAndExit()}>
      <div
        className="questionnaire-reading min-h-screen bg-background pb-[calc(208px+env(safe-area-inset-bottom))]"
        data-large-text={largeText}
        data-high-contrast={highContrast}
      >
        <div ref={progressRef} className="questionnaire-reading-progress sticky top-16 z-30 border-b border-border bg-[#fffaf6]/95 p-4 backdrop-blur">
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid h-9 shrink-0 w-9 place-items-center rounded-full bg-primary-tint text-primary">
                  <PatientIcon name="document" className="h-5 w-5" />
                </span>
                <span className="questionnaire-reading-note text-sm font-black">{sectionNames[safeSectionIndex]}</span>
              </div>
              <div className="flex items-center gap-2">
                <IntegrationStatus compact />
                <Badge variant="primary" size="sm">
                  {answeredCount}/{requiredCount}
                </Badge>
              </div>
            </div>
            <Progress value={answeredCount} max={Math.max(requiredCount, 1)} size="md" />
            {visibleQuestions.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="questionnaire-reading-note text-sm text-foreground" aria-live="polite">
                  {missingQuestions.length > 0
                    ? `已答 ${answeredCount} 题 · 未答 ${missingQuestions.length} 题`
                    : '必答题已全部完成'}
                </p>
                {missingQuestions.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="questionnaire-reading-action min-h-11 border-primary text-primary"
                    disabled={leaving || isSubmitting}
                    onClick={() => locateQuestion(missingQuestions[0], '请先完成此必填项')}
                  >
                    查看未答题
                  </Button>
                )}
              </div>
            )}
            <div role="status" className="questionnaire-reading-note questionnaire-draft-status mt-2 flex items-center gap-1 text-xs text-green-700">
              <CloudArrowUpIcon className="h-4 w-4 shrink-0" />
              {draftStatus === 'saving'
                ? '正在保存草稿…'
                : draftStatus === 'error'
                  ? '草稿保存失败，当前页面仍保留你的修改'
                  : apiMode
                    ? draftStatus === 'saved' || questionnaire?.updatedAt && questionnaire.answers.length > 0
                      ? '草稿已保存，可退出后继续'
                      : '填写时会自动保存草稿'
                    : '演示答案保存在当前标签页'}
            </div>
          </div>
        </div>

        <div className="space-y-4 p-[18px]">
          <div className="flex flex-wrap gap-2" role="group" aria-label="阅读设置">
            <Button
              type="button"
              variant="outline"
              className="questionnaire-reading-toggle min-h-11"
              aria-pressed={largeText}
              onClick={() => togglePreference('largeText')}
            >
              大字模式
            </Button>
            <Button
              type="button"
              variant="outline"
              className="questionnaire-reading-toggle min-h-11"
              aria-pressed={highContrast}
              onClick={() => togglePreference('highContrast')}
            >
              高对比
            </Button>
          </div>
          {apiMode && assistance?.status === 'active' && (
            <div className="rounded-2xl border border-[#efc9ae] bg-[#fff6ef] p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-black">
                    本次由 {assistance.helperName ?? '家属'} 协助回答
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-foreground-muted">
                    开启后新填写的内容会记为“协助人代答”；需要本人完成的题目会在下方提示。
                  </p>
                </div>
                <label className="flex shrink-0 items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={assistMode}
                    onChange={(event) => setAssistMode(event.target.checked)}
                  />
                  协助人代答
                </label>
              </div>
            </div>
          )}
          {returned && (
            <Card padding="md" className="border-primary/40 bg-primary-tint">
              <h2 className="font-semibold">请补充问卷</h2>
              <p className="mt-1 whitespace-pre-wrap break-words">{returnReason || '请联系职工了解需要补充的内容。'}</p>
            </Card>
          )}
          {submitError && (
            <div role="alert" className="questionnaire-reading-note questionnaire-submit-error rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <p>{submitError}</p>
              <Button variant="outline" className="mt-3 min-h-11" onClick={() => {
                if (edits !== lastSaved.current && Object.keys(edits).length > 0 && !window.confirm('重新加载会清除本页尚未保存的修改，已保存答案会保留。继续吗？')) return;
                window.location.reload();
              }}>重新加载问卷</Button>
            </div>
          )}
          {apiMode && questionnaire?.questions.some(question => question.collectionBlocked) && (
            <p className="questionnaire-reading-note rounded-xl border border-border bg-surface p-3 text-sm">
              部分项目已按医院评估安排移出本次填写范围，相关历史答案会保留。这不代表相关项目正常或已完成。
            </p>
          )}
          <fieldset disabled={leaving || isSubmitting} className="space-y-4">
          {currentQuestions.map((question) => (
            <div
              key={question.id}
              id={`question-${question.id}`}
              tabIndex={-1}
              aria-label={question.questionText}
              data-invalid={Boolean(errors[question.id])}
              className="questionnaire-question-anchor rounded-3xl"
            >
              {assistMode && question.assistAllowed === false ? (
                <Card padding="md" className="border-dashed">
                  <p className="text-xs text-foreground-muted">{question.sectionName}</p>
                  <p className="mt-1 font-medium">{question.questionText}</p>
                  <p className="mt-2 text-sm text-amber-700">
                    此题需本人作答或由医务人员现场评估，请关闭“协助人代答”后填写。
                  </p>
                  {errors[question.id] && <p className="mt-2 text-sm text-danger">{errors[question.id]}</p>}
                </Card>

              ) : (
                <QuestionCard
                  key={JSON.stringify([taskId, sectionNames[safeSectionIndex], question.id])}
                  readingControl={<QuestionSpeechButton question={question} activeSpeechRef={activeSpeechRef} />}
                  onInteract={() => {
                    const reading = activeSpeechRef.current;
                    if (reading && reading.questionId !== question.id) reading.stop();
                  }}
                  question={question}
                  value={answers[question.id]}
                  onChange={(value) => handleAnswer(question.id, value)}
                  error={errors[question.id]}
                />
              )}
            </div>
          ))}

          </fieldset>
        </div>

        <div className="fixed inset-x-0 bottom-0 z-50 mx-auto max-w-[430px] border-t border-border bg-surface/95 p-4 shadow-[0_-10px_28px_rgba(94,67,48,.08)] backdrop-blur safe-area-pb min-[520px]:bottom-4 min-[520px]:rounded-b-[34px]">
          <div className="grid grid-cols-2 gap-3" role="group" aria-label="问卷操作">
            <Button variant="outline" className={`questionnaire-reading-action min-h-11 min-w-0 whitespace-nowrap px-3 ${safeSectionIndex === 0 ? 'col-span-2' : ''}`} loading={leaving} disabled={isSubmitting} onClick={() => void saveAndExit()}>
              保存并退出
            </Button>
            {safeSectionIndex > 0 && (
              <Button variant="outline" className="questionnaire-reading-action min-h-11 min-w-0 whitespace-nowrap px-3" disabled={leaving || isSubmitting} onClick={previousSection}>
                <ArrowLeftIcon className="w-4 h-4 mr-1" />
                上一步
              </Button>
            )}
            {safeSectionIndex < sectionNames.length - 1 ? (
              <Button className="questionnaire-reading-action col-span-2 min-h-11 min-w-0 whitespace-nowrap px-3" disabled={leaving || isSubmitting} onClick={nextSection}>
                下一步
                <ArrowRightIcon className="w-4 h-4 ml-1" />
              </Button>
            ) : (
              <Button className="questionnaire-reading-action col-span-2 min-h-11 min-w-0 whitespace-nowrap px-3" loading={isSubmitting} disabled={leaving || isSubmitting} onClick={submit}>
                <CheckCircleIcon className="w-4 h-4 mr-1" />
                检查并提交
              </Button>
            )}
          </div>
        </div>
      </div>
    </PatientLayout>
  );
}
