import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'Sabio 社区版',
  description: 'Sabio 社区版部署、Agent 协作与工作流指南',
  lang: 'zh-CN',
  base: '/doc/',
  cleanUrls: true,
  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'Sabio',
    nav: [
      { text: '开始使用', link: '/guide/quick-start' },
      { text: '深入定制', link: '/customize/onboarding-agent' },
      { text: '核心概念', link: '/concepts/virtual-company' },
      { text: '通信渠道', link: '/channels/channel' },
      { text: '高级配置', link: '/advanced/tool-market' }
    ],
    sidebar: [
      {
        text: '开始使用',
        items: [
          { text: '什么是 Sabio', link: '/guide/what-is-channel' },
          { text: '本地快速开始', link: '/guide/quick-start' },
          { text: '创建第一个 Agent', link: '/start/first-agent' },
          { text: '使用 Sabio 对话', link: '/start/channel-channel' },
        ]
      },
      {
        text: '深入定制',
        items: [
          { text: '新 Agent 入职', link: '/customize/onboarding-agent' },
          { text: '全局成员与专属成员', link: '/customize/global-vs-dedicated-members' },
          { text: '人设与初始记忆', link: '/customize/persona-and-memory' },
          { text: '工具与技能配置', link: '/customize/tools-and-skills' },
          { text: '部门工作守则', link: '/customize/department-rules' }
        ]
      },
      {
        text: '通信渠道',
        items: [
          { text: 'Sabio 内置渠道', link: '/channels/channel' },
          {
            text: '飞书渠道',
            link: '/channels/feishu',
            items: [
              { text: '创建飞书机器人', link: '/channels/feishu-bot' },
              { text: '配置到 Agent', link: '/channels/feishu-agent-config' }
            ]
          }
        ]
      },
      {
        text: '多 Agent 工作流',
        items: [
          { text: '使用引导', link: '/workflow/overview' },
          { text: '配置规划 agent', link: '/workflow/setup' },
          { text: '内置工作流引擎机器人', link: '/workflow/builtin-engine-agent' }
        ]
      },
      {
        text: '核心概念',
        items: [
          { text: '概览', link: '/guide/concepts' },
          { text: '虚拟公司与部门', link: '/concepts/virtual-company' },
          { text: '成员：Person 与 Agent', link: '/concepts/members' },
          { text: 'Agent 模版', link: '/concepts/agent-template' },
          { text: '运行时：Agno', link: '/concepts/runtimes' },
          { text: '部署模式', link: '/concepts/deployment-modes' }
        ]
      },
      {
        text: '部署与开发',
        items: [
          { text: '本地开发', link: '/deploy/local-dev' },
          { text: '生产部署', link: '/deploy/production' },
          { text: '服务配置', link: '/ops/config' },
          { text: '日志', link: '/ops/logs' },
          { text: '登录与认证', link: '/api/auth' },
          { text: '接口路由', link: '/api/routes' },
          { text: 'WebSocket 与 SDK', link: '/agent/websocket' },
          { text: '接口排障', link: '/ops/troubleshooting' }
        ]
      },
      {
        text: '运维与高级配置',
        items: [
          { text: 'Agent 排障', link: '/operations/troubleshooting' },
          { text: '消息监控页面', link: '/operations/message-monitor' },
          { text: '重启规则', link: '/operations/restart-rules' },
          {
            text: '工具市场',
            link: '/advanced/tool-market',
            items: [
              { text: '内置工具', link: '/advanced/builtin-tools' }
            ]
          },
          { text: '技能市场', link: '/advanced/skill-market' },
          { text: 'Agent 模版管理', link: '/advanced/agent-templates' }
        ]
      }
    ],
    search: {
      provider: 'local'
    },
    outline: {
      level: [2, 3],
      label: '本页内容'
    },
    docFooter: {
      prev: '上一页',
      next: '下一页'
    },
    darkModeSwitchLabel: '主题',
    sidebarMenuLabel: '菜单',
    returnToTopLabel: '回到顶部',
    langMenuLabel: '切换语言'
  }
})
