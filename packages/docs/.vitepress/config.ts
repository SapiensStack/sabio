import { defineConfig } from 'vitepress'

function navigation(zh: boolean) {
  const label = (english: string, chinese: string) => zh ? chinese : english
  const path = (route: string) => zh ? '/zh' + route : route

  return {
    nav: [
      { text: label('Get started', '开始使用'), link: path('/guide/quick-start') },
      { text: label('Customization', '深入定制'), link: path('/customize/onboarding-agent') },
      { text: label('Core concepts', '核心概念'), link: path('/concepts/virtual-company') },
      { text: label('Channels', '通信渠道'), link: path('/channels/channel') },
      { text: label('Advanced settings', '高级配置'), link: path('/advanced/tool-market') }
    ],
    sidebar: [
      {
        text: label('Get started', '开始使用'),
        items: [
          { text: label('What is Sabio?', '什么是 Sabio'), link: path('/guide/what-is-channel') },
          { text: label('Local quickstart', '本地快速开始'), link: path('/guide/quick-start') },
          { text: label('Create your first agent', '创建第一个 Agent'), link: path('/start/first-agent') },
          { text: label('Chat in Sabio', '使用 Sabio 对话'), link: path('/start/channel-channel') },
        ]
      },
      {
        text: label('Customization', '深入定制'),
        items: [
          { text: label('Onboard an agent', '新 Agent 入职'), link: path('/customize/onboarding-agent') },
          { text: label('Global and dedicated members', '全局成员与专属成员'), link: path('/customize/global-vs-dedicated-members') },
          { text: label('Persona and initial memory', '人设与初始记忆'), link: path('/customize/persona-and-memory') },
          { text: label('Configure tools and skills', '工具与技能配置'), link: path('/customize/tools-and-skills') },
          { text: label('Department rules', '部门工作守则'), link: path('/customize/department-rules') }
        ]
      },
      {
        text: label('Channels', '通信渠道'),
        items: [
          { text: label('Built-in Sabio channel', 'Sabio 内置渠道'), link: path('/channels/channel') },
          {
            text: label('Feishu channel', '飞书渠道'),
            link: path('/channels/feishu'),
            items: [
              { text: label('Create a Feishu bot', '创建飞书机器人'), link: path('/channels/feishu-bot') },
              { text: label('Connect an agent', '配置到 Agent'), link: path('/channels/feishu-agent-config') }
            ]
          }
        ]
      },
      {
        text: label('Multi-agent workflows', '多 Agent 工作流'),
        items: [
          { text: label('Workflow guide', '使用引导'), link: path('/workflow/overview') },
          { text: label('Configure the planning agent', '配置规划 agent'), link: path('/workflow/setup') },
          { text: label('Built-in workflow bot', '内置工作流引擎机器人'), link: path('/workflow/builtin-engine-agent') }
        ]
      },
      {
        text: label('Core concepts', '核心概念'),
        items: [
          { text: label('Overview', '概览'), link: path('/guide/concepts') },
          { text: label('Virtual companies and departments', '虚拟公司与部门'), link: path('/concepts/virtual-company') },
          { text: label('People and agents', '成员：Person 与 Agent'), link: path('/concepts/members') },
          { text: label('Agent templates', 'Agent 模版'), link: path('/concepts/agent-template') },
          { text: label('Agno runtime', '运行时：Agno'), link: path('/concepts/runtimes') },
          { text: label('Deployment modes', '部署模式'), link: path('/concepts/deployment-modes') }
        ]
      },
      {
        text: label('Deployment and development', '部署与开发'),
        items: [
          { text: label('Local development', '本地开发'), link: path('/deploy/local-dev') },
          { text: label('Production deployment', '生产部署'), link: path('/deploy/production') },
          { text: label('Server configuration', '服务配置'), link: path('/ops/config') },
          { text: label('Logs', '日志'), link: path('/ops/logs') },
          { text: label('Sign-in and authentication', '登录与认证'), link: path('/api/auth') },
          { text: label('API routes', '接口路由'), link: path('/api/routes') },
          { text: label('WebSocket and SDK', 'WebSocket 与 SDK'), link: path('/agent/websocket') },
          { text: label('Troubleshoot the API', '接口排障'), link: path('/ops/troubleshooting') }
        ]
      },
      {
        text: label('Operations and advanced settings', '运维与高级配置'),
        items: [
          { text: label('Troubleshoot agents', 'Agent 排障'), link: path('/operations/troubleshooting') },
          { text: label('Message monitoring', '消息监控页面'), link: path('/operations/message-monitor') },
          { text: label('Restart rules', '重启规则'), link: path('/operations/restart-rules') },
          {
            text: label('Tool marketplace', '工具市场'),
            link: path('/advanced/tool-market'),
            items: [
              { text: label('Built-in tools', '内置工具'), link: path('/advanced/builtin-tools') }
            ]
          },
          { text: label('Skill marketplace', '技能市场'), link: path('/advanced/skill-market') },
          { text: label('Manage agent templates', 'Agent 模版管理'), link: path('/advanced/agent-templates') }
        ]
      }
    ]
  }
}

export default defineConfig({
  title: 'Sabio Community Edition',
  description: 'Deploy Sabio, connect agents and run multi-agent workflows.',
  base: '/doc/',
  cleanUrls: true,
  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'Sabio',
    search: { provider: 'local' },
    outline: { level: [2, 3] }
  },
  locales: {
    root: {
      label: 'English',
      lang: 'en-US',
      themeConfig: navigation(false)
    },
    zh: {
      label: '简体中文',
      lang: 'zh-CN',
      title: 'Sabio 社区版',
      description: 'Sabio 社区版部署、Agent 协作与工作流指南',
      themeConfig: {
        ...navigation(true),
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
    }
  }
})
