/** 只展示服务端已给出的结果；不计算分值、风险或流程状态。 */
export function reportResultText(value: {
  totalScore?: number | null;
  riskLevel?: string | null;
  resultSummary?: string | null;
}): string {
  const pieces: string[] = [];
  if (value.totalScore != null) pieces.push(`总分 ${value.totalScore}`);
  if (value.riskLevel?.trim()) pieces.push(`风险提示：${value.riskLevel}`);
  if (value.resultSummary?.trim()) pieces.push(value.resultSummary);
  if (!pieces.length) return '未提供计分或判定结果';
  return `${value.totalScore == null ? '判定：' : ''}${pieces.join(' · ')}`;
}
