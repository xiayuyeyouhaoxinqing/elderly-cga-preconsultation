export interface ScaleRelease {
  id: string;
  scaleId: string;
  scaleCode: string;
  name: string;
  versionCode: string;
  status: string;
  contentHash: string;
  uploadStaffId: string;
  latestEventId: string;
  source: string;
  snapshot: Record<string, unknown> | null;
  events: { id: string; action: string; operator: string; operatorRole: string; comment: string; createdAt: string }[];
}

export type ReleaseAction = 'submit' | 'return' | 'publish';
export interface ReleaseCommand {
  expectedEventId: string;
  expectedContentHash: string;
  comment: string;
  clinicalSourceConfirmed: boolean;
}
