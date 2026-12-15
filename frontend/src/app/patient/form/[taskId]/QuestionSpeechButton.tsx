import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { SpeakerWaveIcon, StopIcon } from '@heroicons/react/24/outline';
import { getQuestionSpeechText } from '@/components/assessment/questionSpeech';
import { Button } from '@/components/shared/Button';
import type { AssessmentQuestion } from '@/lib/types';

export interface ActiveQuestionSpeech {
  questionId: string;
  stop: () => void;
}

interface QuestionSpeechButtonProps {
  question: AssessmentQuestion;
  activeSpeechRef: RefObject<ActiveQuestionSpeech | null>;
}

export default function QuestionSpeechButton({ question, activeSpeechRef }: QuestionSpeechButtonProps) {
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState('');

  const cancel = useCallback(() => {
    if (!utteranceRef.current) return;

    utteranceRef.current = null;
    activeSpeechRef.current = null;
    window.speechSynthesis.cancel();
  }, [activeSpeechRef]);

  useEffect(() => cancel, [cancel]);

  const stop = () => {
    cancel();
    setReading(false);
  };

  const toggle = () => {
    if (utteranceRef.current) {
      stop();
      return;
    }

    if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') {
      setMessage('当前浏览器不支持朗读，您仍可继续填写。');
      return;
    }

    activeSpeechRef.current?.stop();
    setMessage('');

    try {
      const utterance = new window.SpeechSynthesisUtterance(getQuestionSpeechText(question));
      utterance.lang = 'zh-CN';
      utterance.rate = 0.9;

      const finish = (error?: SpeechSynthesisErrorCode) => {
        if (utteranceRef.current !== utterance) return;

        utteranceRef.current = null;
        activeSpeechRef.current = null;
        setReading(false);
        if (error && error !== 'canceled' && error !== 'interrupted') {
          setMessage('暂时无法朗读，请重试。');
        }
      };

      utterance.onend = () => finish();
      utterance.onerror = (event) => finish(event.error);
      utteranceRef.current = utterance;
      activeSpeechRef.current = { questionId: question.id, stop };
      setReading(true);
      window.speechSynthesis.speak(utterance);
    } catch {
      stop();
      setMessage('暂时无法朗读，请重试。');
    }
  };

  return (
    <div className="mb-4">
      <Button type="button" variant="outline" size="sm" className="min-h-11 gap-2" onClick={toggle}>
        {reading ? (
          <StopIcon className="size-4 shrink-0" aria-hidden="true" />
        ) : (
          <SpeakerWaveIcon className="size-4 shrink-0" aria-hidden="true" />
        )}
        {reading ? '停止朗读' : '朗读本题'}
      </Button>
      <p role="status" className="questionnaire-question-note text-sm text-foreground-muted">
        {message}
      </p>
    </div>
  );
}
