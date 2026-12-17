/** 下面那排可选的按钮（设置 → 通用与数据 → 桌宠底栏 里自选放哪些）；默认见 BAR_DEFAULT */
export const BAR_BTNS = [
  { id: 'voice', act: 'bar-voice', ico: '🎤', title: '按住说话，松开就记', name: '语音' },
  { id: 'input', act: 'bar-input', ico: '⌨', title: '快速记一条（桌宠下面的小输入框）', name: '快速记一条' },
  // 2026-12-08 乐乐面板：默认用 📋 面板 换掉 📅 本周安排（本周安排进了面板的「任务」页）；自定义过底栏的不动
  { id: 'panel', act: 'panel', ico: '📋', title: '打开乐乐面板（回到上次那页）', name: '面板' },
  { id: 'timeline', act: 'timeline', ico: '🕒', title: '时间轴：计划 / 实际 / 对比', name: '时间轴' },
  { id: 'week', act: 'bar-week', ico: '📅', title: '本周安排', name: '本周安排' },
  { id: 'notice', act: 'bar-notice', ico: '🔔', title: '提醒和通知', name: '通知' },
  { id: 'capsule', act: 'bar-capsule', ico: '⬆', title: '缩成屏幕顶部的小胶囊', name: '胶囊' },
  { id: 'pomo', act: 'pomo', ico: '🍅', title: '开始/停止番茄钟', name: '番茄钟' },
  { id: 'timer', act: 'timer', ico: '⏱', title: '计时屏', name: '计时屏' },
  // 2026-12-12 派活：可选，默认不放
  { id: 'agent', act: 'agent', ico: '🤖', title: '派活：说一句或打字，确认后发给 TRAE 宝 / Claude Code / Codex', name: '派活' },
  // 2026-12-12 语音对话光球：可选，默认不放
  { id: 'orb', act: 'orb', ico: '🔮', title: '语音对话：一颗光球，点一下说话', name: '语音对话' },
  { id: 'chat', act: 'chat', ico: '💬', title: '打开聊天窗口', name: '聊天' },
  { id: 'look', act: 'look', ico: '👗', title: '角色与装扮', name: '角色与装扮' },
  // 她 2026-12-03：可选，默认不放进底栏
  { id: 'fun', act: 'bar-fun', ico: '🎮', title: '玩法：这个角色能做的动作和小玩法开关', name: '玩法' },
  // 她 2026-12-03：可选，默认不放
  { id: 'settings', act: 'settings', ico: '⚙️', title: '打开设置（回到上次看的那页）', name: '设置' },
  { id: 'hand', act: 'bar-hand', ico: '✋', title: '手模式开/关（同中键点宠物）', name: '手模式' },
];
export const BAR_DEFAULT = ['voice', 'input', 'panel', 'notice', 'capsule'];
