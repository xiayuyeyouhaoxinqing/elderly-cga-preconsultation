import type { AssessmentScale } from './index';

export interface ScalePreview extends AssessmentScale {
  versionId: string;
  sections: {
    id: string | null;
    name: string;
    conditional: boolean;
    questions: {
      id: string;
      text: string;
      questionType: string;
      required: boolean;
      derived: boolean;
      unit?: string;
      options: { label: string }[];
    }[];
  }[];
}
