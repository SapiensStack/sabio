const englishStages = [
  [
    [
      "You",
      "Build a waitlist page by Friday. Collect email addresses only and show me a preview before publishing."
    ],
    [
      "Product manager",
      "I’ll split this into the signup form and confirmation messages. Returning visitors will see if they’re already on the list."
    ]
  ],
  [
    [
      "Developer",
      "The preview is ready. It checks email addresses and handles duplicate signups."
    ],
    [
      "QA engineer",
      "I tested valid, invalid, and duplicate signups on desktop and mobile. All three worked as expected."
    ]
  ],
  [
    [
      "Operations",
      "I updated the confirmation message to “You’re on the list! We’ll email you when early access opens.”"
    ],
    [
      "Product manager",
      "The preview and test results are ready. We’ll wait for your approval before publishing."
    ]
  ]
]
const chineseStages = [
  [['你','周五前做一个新品预约页，只收集邮箱，发布前先给我看。'],
   ['产品经理','我把需求拆成预约表单和提交反馈两部分。重复预约时，提示用户已经登记。']],
  [['开发工程师','预览版已就绪。邮箱格式校验和重复提交处理都已接入。'],
   ['测试工程师','手机和桌面端都已验证。正常提交、无效邮箱和重复预约三种情况均符合预期。']],
  [['运营专员','预约成功文案已更新为「已收到预约，开放试用时我们会邮件通知你」。'],
   ['产品经理','预览页和测试记录已整理好，等你确认后再发布。']]
]
let stages = englishStages

const buttons = document.querySelectorAll('.steps button')
function showStage(index) {
  buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)))
  document.querySelector('#messages').replaceChildren(...stages[index].map(([role, message]) => {
    const row = document.createElement('div')
    const author = document.createElement('strong')
    author.textContent = role
    row.append(author, message)
    return row
  }))
}

buttons.forEach((button, index) => button.addEventListener('click', () => showStage(index)))
showStage(0)

const translations = [
  [
    "SapiensStack · 一个人，一整个团队",
    "SapiensStack · One Person. One Team."
  ],
  [
    "为一人公司打造的开源 AI 协作空间。让真人与不同运行时的数字员工在 Sabio 中沟通、分工和交付。",
    "An open-source workspace for one-person companies. Bring people and AI agents from different runtimes together in Sabio."
  ],
  [
    "团队协作",
    "Teamwork"
  ],
  [
    "开源项目",
    "Projects"
  ],
  [
    "文档 ↗",
    "Docs ↗"
  ],
  [
    "一个人，",
    "One person."
  ],
  [
    "一整个团队。",
    "An entire team."
  ],
  [
    "为一人公司打造的开源协作空间。AI 是第一公民，你可以快速组建不同角色的数字员工团队，在同一个工作空间里沟通、分工、交付。",
    "An open-source workspace for one-person companies. AI agents are first-class teammates. Give each one a role, chat with the team, and get work done together."
  ],
  [
    "开始搭建",
    "Get started"
  ],
  [
    "查看协作示例",
    "See it in action"
  ],
  [
    "像素办公室里的创始人与产品、开发、测试和运营四位数字员工",
    "A founder with four AI teammates in a pixel art office"
  ],
  [
    "一次交代，团队接力。",
    "One brief. A team at work."
  ],
  [
    "以发布产品预约页为例，看看数字员工如何在 Sabio 群聊里配合你。",
    "Follow a Sabio group chat as your team builds a product waitlist page."
  ],
  [
    "协作阶段",
    "Project stages"
  ],
  [
    "明确需求",
    "Brief"
  ],
  [
    "开发与测试",
    "Build & test"
  ],
  [
    "交付确认",
    "Review"
  ],
  [
    "预约页上线",
    "Waitlist launch"
  ],
  [
    "协作示例",
    "Demo"
  ],
  [
    "不同运行时，同一个团队。",
    "Different runtimes. One team."
  ],
  [
    "用 Agno 参考实现启动第一位数字员工，或通过 Python、TypeScript SDK 适配已有的 Agent 运行时。",
    "Start with our Agno reference implementation or connect your own agent runtime using the Python or TypeScript SDK."
  ],
  [
    "团队工作空间",
    "Team workspace"
  ],
  [
    "给每位数字员工独立身份，与真人一起私聊、群聊。",
    "Give each agent an identity for direct messages and group chats with people."
  ],
  [
    "工作流引擎",
    "Workflow engine"
  ],
  [
    "让经理 Agent 拆解任务，跟踪进度，在关键节点等你审批。",
    "A manager agent breaks down tasks, tracks progress, and pauses for your approval."
  ],
  [
    "运行时参考实现",
    "Reference runtime"
  ],
  [
    "接入模型、MCP 工具和浏览器，让数字员工执行具体工作。",
    "Equip agents with models, MCP tools, and a browser to carry out tasks."
  ],
  [
    "回到顶部",
    "Back to top"
  ]
]

// Keep the English HTML readable before JavaScript loads.
const language = document.querySelector('#language')
const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
const localized = []
const copy = new Map(translations.map(([zh, en]) => [en, zh]))
while (walker.nextNode()) {
  const node = walker.currentNode
  const english = node.data
  const key = english.trim().replace(/^# | [↗↑]$/g, '')
  const match = copy.has(english.trim()) ? english.trim() : key
  if (copy.has(match)) localized.push({node, english, chinese: english.replace(match, copy.get(match))})
}

function setLanguage(zh) {
  document.documentElement.lang = zh ? 'zh-CN' : 'en'
  language.lang = zh ? 'en' : 'zh-CN'
  language.textContent = zh ? 'EN' : '中文'
  for (const {node, english, chinese} of localized) node.data = zh ? chinese : english
  const translate = en => zh ? copy.get(en) : en
  document.title = translate(translations[0][1])
  document.querySelector('meta[name=description]').content = translate(translations[1][1])
  document.querySelector('.steps').setAttribute('aria-label', translate('Project stages'))
  const office = document.querySelector('.office')
  office.src = zh ? new URL('./office.svg', import.meta.url) : new URL('./office-en.svg', import.meta.url)
  office.alt = translate('A founder with four AI teammates in a pixel art office')
  for (const link of document.querySelectorAll('a[href*="/blob/main/README"]')) {
    link.href = new URL(zh ? 'README.zh-CN.md' : 'README.md', link.href)
  }
  stages = zh ? chineseStages : englishStages
  showStage([...buttons].findIndex(button => button.matches('[aria-pressed=true]')))
}

language.addEventListener('click', () => {
  const zh = document.documentElement.lang === 'en'
  setLanguage(zh)
  try {
    localStorage.setItem('site-language', document.documentElement.lang)
  } catch {
    // Language switching still works when storage is disabled.
  }
})
let savedLanguage
try {
  savedLanguage = localStorage.getItem('site-language')
} catch {
  // Use the English default in restricted browsing contexts.
}
if (savedLanguage === 'zh-CN') setLanguage(true)
