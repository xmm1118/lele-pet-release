/** 礼物版：不带任何个人表格和账号，飞书相关功能要用时提示「找送你桌宠的人开通」。 */
export const GIFT = true;
export const FEISHU_DEFAULTS = { appId: '', appSecret: '', appToken: '', todosTableId: '', ideasTableId: '', sliceTableId: '', endpoint: '', mealsAppToken: '', mealsTableId: '', galleryTableId: '', pomoTableId: '', pomoRowId: '', expenseTableId: '', habitTableId: '', habitCfgTableId: '', stashDoc: '', dubanAppToken: '', dubanTableId: '' };
export const OLD_BASES = { growth: '', workbench: '' };
export const DEMO_DATA_PATH = 'C:\\Users\\你\\AppData\\Roaming\\桌宠\\pet-data.json';
Object.assign(FEISHU_DEFAULTS, {
  dayReviewTableId: '', weekReviewTableId: '', projTableId: '', startTableId: '', fixedTableId: '',
  goalsTableId: '', monthReviewTableId: '', flowerTableId: '', expTableId: '', tipTableId: '', flowTableId: '', moodTableId: '',
});
/** 礼物版不检查更新 */
export const UPDATE_URLS: string[] = [];
