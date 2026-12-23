/**
 * 帮助中心的内容与筛选。
 *
 * 答案只描述仓库里已经实现的行为（自动保存草稿、从上次位置继续、扫码令牌登录、
 * 签署版 Word 下载、协助授权），避免承诺页面并不存在的功能。
 */

export type HelpCategoryId = 'login' | 'save' | 'resume' | 'download' | 'assist';

export interface HelpCategory {
  readonly id: HelpCategoryId;
  readonly label: string;
}

export interface HelpFaqItem {
  readonly id: string;
  readonly category: HelpCategoryId;
  readonly question: string;
  readonly answer: string;
}

export interface HelpFilter {
  readonly category?: 'all' | HelpCategoryId;
  readonly keyword?: string;
}

export const HELP_CATEGORIES: readonly HelpCategory[] = [
  { id: 'login', label: '登录' },
  { id: 'save', label: '保存' },
  { id: 'resume', label: '续填' },
  { id: 'download', label: '下载' },
  { id: 'assist', label: '协助与隐私' },
];

export const HELP_FAQ: readonly HelpFaqItem[] = [
  {
    id: 'login-method',
    category: 'login',
    question: '患者端怎么登录？',
    answer:
      '在登录页选择患者身份，输入姓名与住院号即可登录。护士也可以在任务页出示院内一次性扫码令牌，粘贴令牌后核验登录。',
  },
  {
    id: 'login-failed',
    category: 'login',
    question: '提示姓名或住院号不正确怎么办？',
    answer:
      '先核对输入是否与护士登记的信息一致，注意住院号不要多输空格。仍然无法登录时，请护士在患者管理中核对档案后再试。',
  },
  {
    id: 'login-expired',
    category: 'login',
    question: '页面提示会话失效，需要重新登录吗？',
    answer:
      '需要重新验证身份。已经保存的草稿不会因为会话失效而丢失，重新登录后可以继续填写。',
  },
  {
    id: 'save-exit',
    category: 'save',
    question: '填写中途可以退出吗？',
    answer:
      '可以。每答完一题会自动保存草稿，页面会提示「草稿已保存，可退出后继续」。',
  },
  {
    id: 'save-failed',
    category: 'save',
    question: '提示保存失败怎么办？',
    answer:
      '先确认网络是否正常，页面顶部会在连接中断时给出提示。网络恢复后重新作答一题即可再次触发保存，已填内容不会立即清空。',
  },
  {
    id: 'resume-how',
    category: 'resume',
    question: '怎么继续没答完的问卷？',
    answer:
      '重新登录后回到患者首页，任务卡片会显示「继续评估」；也可以在任务列表点击「继续」，直接回到上次填到的位置。',
  },
  {
    id: 'resume-score',
    category: 'resume',
    question: '续填会不会重复计分？',
    answer:
      '不会。续填沿用同一份草稿，只有提交后才进入护士复核，未提交前不会生成新的评估记录。',
  },
  {
    id: 'download-report',
    category: 'download',
    question: '患者可以自己下载评估报告吗？',
    answer:
      '患者端暂不提供报告下载。报告由医护人员在报告版本记录中下载签署版 Word 后打印或转交。',
  },
  {
    id: 'download-open',
    category: 'download',
    question: '下载的文件打不开怎么办？',
    answer:
      '签署版报告是 Word 文档，请用 Word 或 WPS 打开；手机上需要先安装对应的办公软件。',
  },
  {
    id: 'assist-family',
    category: 'assist',
    question: '可以让家属代为回答吗？',
    answer:
      '可以。需要先在「协助授权」中登记协助人及其与患者的关系。代答的项目会在报告里单独标明来源，便于医生判断。',
  },
  {
    id: 'assist-voice',
    category: 'assist',
    question: '看不清或不会操作怎么办？',
    answer:
      '可以请现场工作人员协助，也可以使用题目旁的朗读按钮听题，听完再选择答案。',
  },
  {
    id: 'assist-privacy',
    category: 'assist',
    question: '填写的内容会被谁看到？',
    answer:
      '内容仅用于本次老年综合评估，医护团队在授权范围内查看。家属协助填写的内容会标注代答来源。',
  },
];

/** 关键词归一化：去首尾空格并转小写，空串表示不限。 */
export function normalizeHelpKeyword(input: string): string {
  return input.trim().toLowerCase();
}

/** 按分类与关键词筛选，返回新数组并保持原顺序，不修改入参。 */
export function filterHelpFaq(
  items: readonly HelpFaqItem[],
  filter: HelpFilter = {},
): HelpFaqItem[] {
  const keyword = normalizeHelpKeyword(filter.keyword ?? '');
  const category = filter.category ?? 'all';
  return items.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (!keyword) return true;
    return normalizeHelpKeyword(`${item.question} ${item.answer}`).includes(keyword);
  });
}
