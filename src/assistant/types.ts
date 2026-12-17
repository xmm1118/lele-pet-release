/**
 * 乐乐小助手 —— 公共类型 & 解析接口。
 * provider='rules' 是不联网的中文规则解析；以后接大模型只需实现同一个 AssistantParser 接口。
 */
import type { WorkMode } from './modes';
export type { WorkMode };

export type AssistantProvider = 'rules' | 'llm';

export interface ParseContext {
  /** 「现在」——测试时可传固定时间 */
  now: Date;
  /** 当前工作模式：说不出属于哪类时就归到它 */
  mode: WorkMode;
  /** 看不出属于哪类时的默认分类（九类之一，默认「日常」） */
  defaultCat?: string;
}

export type Priority = '高' | '中' | '低';

export interface DraftTodo {
  title: string;
  mode: WorkMode;
  /** 毫秒时间戳；没说日期为 null */
  due: number | null;
  /** 说了具体几点（否则 due 为当天 23:59） */
  hasTime: boolean;
  /** 句子里有「截止/之前/前/ddl」等截止词 */
  isDeadline: boolean;
  priority: Priority;
  estMinutes: number | null;
  raw: string;
  /** 图片识别出的「日程」（会议/上课等，有具体时间）；存进「待办」表，卡片标题显示「日程」 */
  isEvent?: boolean;
  /** 计划分类（工作/科研/成长/运动/休息/社交/娱乐/日常/机动） */
  cat?: string;
}

export interface DraftIdea {
  content: string;
  mode: WorkMode;
  /** 九类分类（卡片上选） */
  cat?: string;
  tags: string[];
  raw: string;
}

export type QueryRange = 'today' | 'tomorrow' | 'week' | 'month' | 'overdue';

export type AssistantIntent =
  | { kind: 'todo'; todo: DraftTodo }
  | { kind: 'idea'; idea: DraftIdea }
  | { kind: 'plan_today' }
  | { kind: 'query'; range: QueryRange; deadlinesOnly: boolean }
  | { kind: 'meal'; meal: import('./meal-parser').DraftMeal }
  | { kind: 'meals_today' }
  | { kind: 'expense'; expense: import('./life-parser').DraftExpense }
  | { kind: 'habit'; habit: import('./life-parser').DraftHabit }
  | { kind: 'done'; keyword: string }
  | { kind: 'help' }
  | { kind: 'pomo'; action: 'start' | 'stop'; minutes: number | null; task: string }
  | { kind: 'unknown'; text: string };

export interface AssistantParser {
  provider: AssistantProvider;
  parse(text: string, ctx: ParseContext): Promise<AssistantIntent>;
}
