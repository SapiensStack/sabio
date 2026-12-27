/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,js,ts}'],
  theme: { extend: {} },
  plugins: [require('daisyui')],
  daisyui: {
    themes: [
      {
        light: {
          // ── 主色调：Anthropic 橙棕 ──────────────────────────
          'primary':          '#D97757',
          'primary-content':  '#FFFFFF',
          // ── 次要 / 强调 ────────────────────────────────────
          'secondary':        '#8C7B6B',
          'secondary-content':'#FFFFFF',
          'accent':           '#C96442',
          'accent-content':   '#FFFFFF',
          // ── 中性（侧边栏 / 深色面板）──────────────────────
          'neutral':          '#2D2A26',
          'neutral-content':  '#F0EDE7',
          // ── 基础背景：暖米白系 ─────────────────────────────
          'base-100':         '#F7F5F0',   // 主背景
          'base-200':         '#EDE9E2',   // hover / 次级背景
          'base-300':         '#E0DBD3',   // 边框 / 分割线
          'base-content':     '#1A1A1A',   // 主文字
          // ── 语义色 ────────────────────────────────────────
          'info':             '#3B82F6',
          'info-content':     '#FFFFFF',
          'success':          '#22C55E',
          'success-content':  '#FFFFFF',
          'warning':          '#F59E0B',
          'warning-content':  '#FFFFFF',
          'error':            '#EF4444',
          'error-content':    '#FFFFFF',
          // ── 圆角 ──────────────────────────────────────────
          '--rounded-box':    '6px',
          '--rounded-btn':    '4px',
          '--rounded-badge':  '4px',
        },
      },
      'dracula',
    ],
    darkTheme: 'dracula',
  },
}
