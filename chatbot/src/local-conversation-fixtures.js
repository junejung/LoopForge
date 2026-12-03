import { lfT } from "./i18n.js";

const conversations = [
  {
    id: "home",
    title: lfT("把工作台首页打磨得更顺手", "Polish the workbench home page"),
    steps: [lfT("梳理工作区层级", "Map out the workspace layers"), lfT("统一侧栏尺寸", "Unify sidebar sizes"), lfT("补齐交互验收项", "Fill in the interaction acceptance items")],
    messages: [
      ["user", lfT("首页参考 Grasp，保留原来的业务功能，把侧栏和按钮交互一起整理一下。", "Use Grasp as the reference for the home page, keep the existing business features, and tidy up the sidebar and button interactions together.")],
      ["assistant", lfT("我先把工作区分成常用入口、会话导航和内容区。入口栏保持 56px，会话侧栏采用 304px，使用白底、浅灰选中态和细边框。\n\n已梳理需要保留的功能：项目与模型选择、引用文件、会话搜索、归档和重命名。图标播放自身动效，按钮本体保持原位。", "I'll split the workspace into quick entry points, conversation navigation and the content area. The entry rail stays at 56px and the conversation sidebar is 304px, with a white background, a light gray selected state and thin borders.\n\nFeatures to keep: project and model selection, file references, conversation search, archiving and renaming. Icons play their own animation while the button itself stays put.")],
      ["user", lfT("设置和执行机器放在一起，别再占两个入口。", "Put settings and runners together; they shouldn't take two entry points.")],
      ["assistant", lfT("入口已经合并到设置，点击默认进入个人配置；执行机器仍可从设置列表打开。再次点击齿轮返回首页，标题旁的按钮用于收起设置导航。\n\n**已完成**：侧栏尺寸、入口归并、边框与悬停颜色。\n\n**待确认**：长会话标题的省略效果，以及窄屏下展开侧栏后的阅读空间。确认后就可以收尾这轮首页调整。", "The entry points are merged into Settings, which opens Personal settings by default; runners can still be opened from the settings list. Clicking the gear again returns to the home page, and the button next to the title collapses the settings navigation.\n\n**Done**: sidebar sizes, merged entry points, border and hover colors.\n\n**To confirm**: how long conversation titles are truncated, and how much reading space is left on narrow screens once the sidebar is open. After that we can wrap up this round of home page changes.")],
    ],
  },
  {
    id: "release",
    title: lfT("整理本周发布清单与验收项", "Prepare this week's release checklist and acceptance items"),
    steps: [lfT("汇总本周变更", "Summarize this week's changes"), lfT("核对负责人和验收项", "Check owners and acceptance items"), lfT("整理发布阻塞", "List release blockers")],
    messages: [
      ["user", lfT("帮我整理一下这周要发布的内容，按负责人和验收状态列出来。", "Help me put together what ships this week, listed by owner and acceptance status.")],
      ["assistant", lfT("本周发布范围已经分成三项：\n\n| 内容 | 负责人 | 验收状态 |\n| --- | --- | --- |\n| 登录状态恢复 | 林悦 | 桌面端通过，移动端待回归 |\n| 任务完成通知 | 陈默 | 待确认默认开关 |\n| 项目列表搜索 | 周宁 | 正常与空结果流程通过 |\n\n发布说明可以先整理，发布时间需要等前两项确认后再定。", "This week's release scope falls into three items:\n\n| Item | Owner | Acceptance status |\n| --- | --- | --- |\n| Login state recovery | Lin Yue | Passed on desktop, mobile regression pending |\n| Task completion notifications | Chen Mo | Default switch to be confirmed |\n| Project list search | Zhou Ning | Normal and empty-result flows passed |\n\nRelease notes can be drafted now; the release date depends on the first two items being confirmed.")],
      ["user", lfT("先把阻塞项单独列出来，给我一个推进顺序。", "List the blockers separately and give me an order to push them in.")],
      ["assistant", lfT("当前有两个发布阻塞：\n\n1. **移动端登录恢复**：林悦补齐 Safari 下刷新和重新打开页面的回归结果。\n2. **通知默认选项**：陈默确认新用户默认开启哪些通知，避免上线后重复提醒。\n\n建议先完成移动端回归，再确认通知文案与默认值，最后统一跑发布验收。项目搜索已通过，可以直接进入发布清单，不必等待补测。", "There are two release blockers:\n\n1. **Mobile login recovery**: Lin Yue adds regression results for refreshing and reopening the page in Safari.\n2. **Notification defaults**: Chen Mo confirms which notifications are on by default for new users, to avoid duplicate reminders after launch.\n\nI suggest finishing the mobile regression first, then confirming the notification copy and defaults, and running release acceptance once at the end. Project search has passed, so it can go straight onto the release checklist without waiting for more testing.")],
    ],
  },
  {
    id: "flow",
    title: lfT("设计需求分析到测试的协作流程", "Design a collaboration flow from requirement analysis to testing"),
    steps: [lfT("明确阶段输入与输出", "Define inputs and outputs for each stage"), lfT("补齐人工确认节点", "Add manual confirmation steps"), lfT("整理测试回退路径", "Map the rollback path for testing")],
    messages: [
      ["user", lfT("想把需求分析、开发和测试串起来，先帮我设计一个协作流程。", "I want to connect requirement analysis, development and testing. Help me design a collaboration flow first.")],
      ["assistant", lfT("建议每个阶段只推进一个明确结果：\n\n- **需求澄清**：目标、范围和验收标准。\n- **方案评审**：实施方案、影响面和主要风险。\n- **开发实现**：代码变更及自测记录。\n- **测试验收**：回归结果与遗留问题。\n\n测试未通过时回到开发，避免带着未解决的问题进入交付。", "Each stage should push toward one clear result:\n\n- **Requirement clarification**: goals, scope and acceptance criteria.\n- **Design review**: the implementation plan, impact and main risks.\n- **Development**: code changes and self-test notes.\n- **Test acceptance**: regression results and open issues.\n\nWhen testing fails, go back to development so unresolved problems never reach delivery.")],
      ["user", lfT("开发前增加人工确认，测试失败要能退回去。", "Add a manual confirmation before development, and let failed tests send work back.")],
      ["assistant", lfT("人工确认放在方案评审之后，流程图如下：\n\n```mermaid filename=需求协作流程.mmd\nflowchart TD\n  A[需求澄清] --> B[方案评审]\n  B --> C{人工确认}\n  C -->|通过| D[开发实现]\n  C -->|补充信息| A\n  D --> E[测试验收]\n  E -->|未通过| D\n  E -->|通过| F[交付归档]\n```\n\n每次回退都记录原因和待修复项，已经通过的确认仍保留。当前流程已补齐，接下来需要确认由谁负责人工确认，以及测试阶段的最终验收人。", "The manual confirmation sits after the design review. The flowchart looks like this:\n\n```mermaid filename=requirement-collaboration-flow.mmd\nflowchart TD\n  A[Clarify requirement] --> B[Design review]\n  B --> C{Manual confirmation}\n  C -->|Approved| D[Development]\n  C -->|More info needed| A\n  D --> E[Test acceptance]\n  E -->|Failed| D\n  E -->|Passed| F[Archive delivery]\n```\n\nEvery rollback records its reason and the items to fix, and confirmations already given stay in place. The flow is complete; what's left is deciding who owns the manual confirmation and who signs off in the testing stage.")],
    ],
  },
  {
    id: "mobile",
    title: lfT("检查移动端的布局与操作体验", "Check layout and interaction on mobile"),
    steps: [lfT("检查窄屏空间分配", "Check space allocation on narrow screens"), lfT("梳理输入区遮挡问题", "Look into the input area being covered"), lfT("列出移动端验收路径", "List the mobile acceptance paths")],
    messages: [
      ["user", lfT("看看手机上哪些地方还需要优化，尤其是侧栏和输入框。", "Look at what still needs work on phones, especially the sidebar and the input box.")],
      ["assistant", lfT("窄屏上需要优先处理三件事：\n\n1. 侧栏打开时覆盖内容区，收起后恢复完整阅读宽度。\n2. 长标题只占一行，更多操作保持可点。\n3. 输入框随内容增高，但保留模型选择和发送按钮的位置。\n\n这轮先覆盖 390px 和 430px 两种常用宽度。", "Three things need attention first on narrow screens:\n\n1. When the sidebar is open it covers the content area, and closing it restores the full reading width.\n2. Long titles take a single line while the more-actions button stays tappable.\n3. The input box grows with its content but keeps room for the model picker and the send button.\n\nThis round covers the two common widths, 390px and 430px.")],
      ["user", lfT("先解决侧栏占用太多空间的问题，再检查键盘弹起。", "Fix the sidebar taking too much space first, then check the keyboard opening.")],
      ["assistant", lfT("侧栏改成覆盖式展开，关闭后不再预留空白列；设置面板采用相同的展开和收起方式。\n\n**当前进度**：导航宽度和长标题处理已整理完成。\n\n**下一步**：在手机上检查键盘弹起后输入框是否可见、发送按钮是否被遮住，以及关闭侧栏后焦点能否回到输入区。桌面端布局继续保持原来的多列工作区。", "The sidebar now opens as an overlay and leaves no blank column once closed; the settings panel opens and closes the same way.\n\n**Progress**: navigation width and long-title handling are done.\n\n**Next**: on a phone, check that the input box stays visible when the keyboard opens, that the send button isn't covered, and that focus returns to the input area after the sidebar closes. The desktop layout keeps its multi-column workspace.")],
    ],
  },
  {
    id: "search",
    title: lfT("给项目列表增加搜索和筛选", "Add search and filters to the project list"),
    messages: [
      ["user", lfT("项目越来越多了，列表里加一个搜索，再按我参与的项目筛一下。", "There are more and more projects. Add a search to the list, and a filter for projects I'm part of.")],
      ["assistant", lfT("搜索按项目名称和简介匹配，筛选提供全部项目与我参与的项目。两者可以组合使用，切换筛选后保留搜索词。\n\n没有结果时显示当前条件，并提供清空搜索入口；没有任何项目时仍保留原来的新建项目操作。", "Search matches project names and descriptions, and the filter offers all projects or projects I'm part of. They can be combined, and switching the filter keeps the search term.\n\nWhen there are no results, the current conditions are shown with a way to clear the search; when there are no projects at all, the original create project action stays.")],
      ["user", lfT("输入空格和大小写也处理一下，切换筛选别跳回别的页面。", "Handle spaces and letter case in the input too, and don't jump to another page when switching filters.")],
      ["assistant", lfT("已把首尾空格和大小写差异纳入匹配规则。搜索与筛选只更新当前列表，页面位置保持稳定。\n\n验收覆盖了中文名称、英文大小写、纯空格、无结果和组合筛选。结果均符合预期，原有项目详情、新建和成员管理入口继续可用。", "Leading and trailing spaces and case differences are now part of the matching rules. Search and filter only update the current list, so the page position stays stable.\n\nAcceptance covered Chinese names, English letter case, whitespace-only input, no results and combined filters. All results were as expected, and the existing project details, create and member management entry points still work.")],
    ],
  },
  {
    id: "settings",
    title: lfT("合并个人配置与工作区设置", "Merge personal settings and workspace settings"),
    messages: [
      ["user", lfT("个人配置和工作区配置分开有点绕，合并成一个设置入口。", "Having personal settings and workspace settings apart is confusing. Merge them into one settings entry.")],
      ["assistant", lfT("可以把设置作为统一入口，默认显示个人配置，再按管理内容分组：\n\n- 个人配置与工作台外观\n- 项目配置和 Bot 管理\n- 流程、角色与能力资产\n- 执行机器与运行环境\n\n原有配置表单保持原来的保存方式，导航只负责组织入口。", "Settings can be the single entry point, showing Personal settings by default and grouping the rest by what you manage:\n\n- Personal settings and workbench appearance\n- Project settings and bot management\n- Flows, roles and capability assets\n- Runners and runtime environments\n\nThe existing settings forms keep their saving behavior; the navigation only organizes the entry points.")],
      ["user", lfT("进入设置默认个人配置，再点一次齿轮返回首页。", "Opening settings should land on Personal settings, and clicking the gear again goes back to the home page.")],
      ["assistant", lfT("已按这个交互整理：首次点击齿轮打开个人配置；在设置内再次点击返回首页。标题旁的按钮只收起设置导航，保留当前配置页面。\n\n已核对个人配置、项目配置与执行机器三条路径，点击全局齿轮均可返回首页；会话侧栏仍保留自己的展开状态。", "Done as described: the first click on the gear opens Personal settings, and clicking it again inside settings returns to the home page. The button next to the title only collapses the settings navigation and keeps the current page.\n\nI checked the Personal settings, project settings and runner paths: the global gear returns to the home page from each of them, and the conversation sidebar keeps its own expanded state.")],
    ],
  },
  {
    id: "icons",
    title: lfT("让图标动效更自然一些", "Make icon animations feel more natural"),
    messages: [
      ["user", lfT("按钮 hover 的时候别上下跳，让图标自己播放动画就好。", "Buttons shouldn't bounce up and down on hover; just let the icon play its own animation.")],
      ["assistant", lfT("会把按钮本体的位移和缩放移除，保留图标内部笔画的动画。悬停反馈主要通过浅灰底色和落点扩散体现，选中状态使用更稳定的灰色。\n\n键盘聚焦时同样提供反馈，减少动态效果的系统设置下会缩短过渡。", "I'll remove the movement and scaling of the button itself and keep the animation of the strokes inside the icon. Hover feedback comes mainly from a light gray background and a ripple from the pointer, and the selected state uses a steadier gray.\n\nKeyboard focus gets the same feedback, and transitions get shorter when the system asks for reduced motion.")],
      ["user", lfT("新对话不要浮起来，设置和导航图标也统一。", "The new conversation button shouldn't float, and unify the settings and navigation icons too.")],
      ["assistant", lfT("新对话按钮的悬浮阴影已移除，导航和设置入口使用同一组中性色。图标可以播放内部动画，按钮边界与文字位置保持固定。\n\n已检查鼠标悬停、键盘聚焦、触屏点击和禁用状态，连续移入移出也不会造成布局抖动。这轮交互整理可以验收。", "The hover shadow on the new conversation button is gone, and the navigation and settings entries use the same neutral colors. Icons can play their inner animation while button edges and text positions stay fixed.\n\nI checked mouse hover, keyboard focus, touch taps and the disabled state, and moving in and out repeatedly causes no layout shake. This round of interaction cleanup is ready for acceptance.")],
    ],
  },
  {
    id: "review",
    title: lfT("梳理代码评审中的待处理问题", "Work through the open code review issues"),
    messages: [
      ["user", lfT("把评审意见整理一下，先处理影响使用的问题，样式建议放后面。", "Sort out the review comments. Fix the issues that affect usage first, and put style suggestions last.")],
      ["assistant", lfT("评审意见已分成三组：\n\n| 优先级 | 问题 | 处理方式 |\n| --- | --- | --- |\n| 高 | 切换项目后沿用旧筛选条件 | 切换时重置列表状态 |\n| 中 | 空结果页缺少恢复入口 | 增加清空条件操作 |\n| 低 | 列表间距不一致 | 统一行高与内边距 |\n\n前两项影响操作闭环，建议先修复并回归。", "The review comments fall into three groups:\n\n| Priority | Issue | Fix |\n| --- | --- | --- |\n| High | Old filters carry over after switching projects | Reset the list state on switch |\n| Medium | The empty-result page has no way to recover | Add a clear-conditions action |\n| Low | Inconsistent list spacing | Unify row height and padding |\n\nThe first two break the action loop, so I suggest fixing and regression-testing them first.")],
      ["user", lfT("处理完前两项，再检查有没有把用户选择丢掉。", "After the first two, check that we didn't lose anything the user selected.")],
      ["assistant", lfT("前两项已完成整理，回归结果如下：\n\n- 切换项目会清理不适用的筛选条件，不会继续展示旧项目数据。\n- 空结果页可以一键清空条件，回到完整列表。\n- 用户已选择的模型和工作区外观没有被列表刷新覆盖。\n\n剩余间距调整已单独记录，可以跟随下一轮界面整理一起处理。", "The first two are done; regression results:\n\n- Switching projects clears filters that no longer apply, so data from the old project no longer shows.\n- The empty-result page can clear the conditions in one click and return to the full list.\n- The model and workspace appearance the user selected were not overwritten by list refreshes.\n\nThe remaining spacing changes are recorded separately and can go in with the next round of UI cleanup.")],
    ],
  },
  {
    id: "docs",
    title: lfT("补齐新同事的项目上手文档", "Write a project onboarding doc for new teammates"),
    messages: [
      ["user", lfT("新同事第一次进来不知道从哪里开始，补一份项目上手文档。", "New teammates don't know where to start on their first day. Add a project onboarding doc.")],
      ["assistant", lfT("文档会围绕第一次完成协作来写：加入项目、检查个人配置、选择模型、发起对话、查看产物和确认交付。\n\n安装细节单独放在开发环境部分，避免第一屏就堆满配置项。遇到权限不足时说明应该找项目负责人确认。", "The doc is built around completing a first collaboration: join the project, check Personal settings, choose a model, start a conversation, view artifacts and confirm delivery.\n\nInstallation details go in a separate development environment section so the first screen isn't packed with settings. When permissions are missing, it says to ask the project owner.")],
      ["user", lfT("把最短操作路径写出来，再加常见问题。", "Write out the shortest path, then add common questions.")],
      ["assistant", lfT("上手文档已经整理好：\n\n```markdown filename=项目上手指南.md\n# 项目上手指南\n\n## 第一次完成协作\n1. 在项目列表找到团队项目，确认已经加入。\n2. 打开设置，检查个人配置中的模型凭据。\n3. 返回工作台，选择项目与模型。\n4. 新建对话，说明目标、约束和验收标准。\n5. 在产物面板查看文档与流程图，确认下一步。\n\n## 常见问题\n- 看不到项目：请项目负责人检查成员权限。\n- 无法发送消息：检查模型凭据和网络连接。\n- 不确定如何提需求：先写要解决的问题，再补充使用场景。\n\n## 交付前检查\n- 验收条件是否齐全。\n- 遗留问题是否明确负责人。\n- 产物是否能从会话中重新找到。\n```\n\n最短路径和常见问题已补齐，内容可以交给新同事按步骤走一遍；后续根据实际卡点继续更新。", "The onboarding doc is ready:\n\n```markdown filename=project-onboarding-guide.md\n# Project onboarding guide\n\n## Your first collaboration\n1. Find the team project in the project list and make sure you have joined it.\n2. Open Settings and check the model credentials in Personal settings.\n3. Go back to the workbench and choose a project and model.\n4. Start a conversation and state the goal, constraints and acceptance criteria.\n5. Review documents and flowcharts in the artifacts panel and confirm the next step.\n\n## Common questions\n- Can't see the project: ask the project owner to check your membership.\n- Can't send messages: check the model credentials and your network connection.\n- Not sure how to file a requirement: describe the problem first, then add usage scenarios.\n\n## Before delivery\n- Are the acceptance criteria complete?\n- Does every open issue have an owner?\n- Can the artifacts be found again from the conversation?\n```\n\nThe shortest path and the common questions are in. A new teammate can walk through it step by step, and we'll keep updating it as people hit real snags.")],
    ],
  },
  {
    id: "runners",
    title: lfT("检查执行机器的连接状态", "Check runner connection status"),
    messages: [
      ["user", lfT("执行机器有时显示离线，先整理一下排查顺序。", "Runners sometimes show offline. Let's put together a troubleshooting order first.")],
      ["assistant", lfT("建议按心跳、网络、凭据和版本四个层次排查：\n\n1. 查看最近一次心跳，区分短暂延迟和持续离线。\n2. 在执行机器上确认服务进程与网络连通。\n3. 检查连接凭据是否过期或被撤销。\n4. 对照控制台要求核对客户端版本。\n\n排查前先记录当前任务，避免重连时丢失上下文。", "I suggest troubleshooting in four layers: heartbeat, network, credentials and version:\n\n1. Check the latest heartbeat to tell a brief delay from a lasting outage.\n2. On the runner, confirm the service process is running and the network is reachable.\n3. Check whether the connection credentials have expired or been revoked.\n4. Compare the client version with what the console requires.\n\nNote the current task before troubleshooting so context isn't lost when it reconnects.")],
      ["user", lfT("把离线和忙碌的区别也写清楚，方便值班时判断。", "Also spell out the difference between offline and busy so the on-call person can tell.")],
      ["assistant", lfT("已补齐状态说明：\n\n- **在线空闲**：心跳正常，可以接受新任务。\n- **在线忙碌**：心跳正常，正在处理已有任务。\n- **离线**：心跳超过阈值，需要检查进程和连接。\n\n排查顺序与状态说明已整理完成。遇到忙碌机器先查看当前任务，遇到持续离线再检查服务，不会因为列表状态就直接中断正在进行的工作。", "Status descriptions added:\n\n- **Online, idle**: heartbeat is normal and it can accept new tasks.\n- **Online, busy**: heartbeat is normal and it is working on existing tasks.\n- **Offline**: the heartbeat is past the threshold, so check the process and the connection.\n\nThe troubleshooting order and status descriptions are done. For a busy runner, look at its current task first; for one that stays offline, check the service. A status in the list alone should never interrupt work in progress.")],
    ],
  },
  {
    id: "notify",
    title: lfT("优化任务完成后的消息通知", "Improve notifications after tasks finish"),
    messages: [
      ["user", lfT("任务完成后消息太多，成功、失败和需要我确认的情况分开处理。", "Too many messages after a task finishes. Handle success, failure and needs-my-confirmation separately.")],
      ["assistant", lfT("建议按是否需要你采取行动来分层：\n\n- 普通完成：汇总到工作台，不重复弹出提醒。\n- 执行失败：保留失败原因和重新处理入口。\n- 等待确认：明确需要确认的内容和下一步。\n\n同一任务的状态更新合并，避免把过程消息当成多条新通知。", "I suggest layering them by whether you need to act:\n\n- Normal completion: summarized in the workbench, no repeated pop-ups.\n- Failure: keep the reason and a way to handle it again.\n- Waiting for confirmation: state what needs confirming and the next step.\n\nStatus updates for the same task are merged so progress messages aren't treated as new notifications.")],
      ["user", lfT("等待确认要一直能找回来，已读之后也别丢。", "Items waiting for confirmation must always be findable, even after being read.")],
      ["assistant", lfT("通知规则已补齐：已读只改变阅读状态，不会移除待确认事项；确认完成后才从待办列表收起，历史记录仍能查看。\n\n验收覆盖普通完成、连续失败、重复事件和已读后重新打开四种路径。结论是提醒数量可以收敛，同时保留失败处理与人工确认的完整入口。", "Notification rules are in place: marking as read only changes the read state and never removes pending confirmations. An item leaves the to-do list only once confirmed, and the history stays available.\n\nAcceptance covered four paths: normal completion, repeated failures, duplicate events and reopening after read. The result is that reminders can be cut back while the failure handling and manual confirmation entry points stay complete.")],
    ],
  },
  {
    id: "summary",
    title: lfT("整理这次迭代的交付记录", "Write up the delivery notes for this iteration"),
    messages: [
      ["user", lfT("把这一轮的调整整理成一份交付记录，说明改了什么，还有哪些待办。", "Turn this round of changes into a delivery record: what changed and what's still to do.")],
      ["assistant", lfT("这一轮可以按导航、交互和协作能力三部分归档。交付记录会同时保留验收结果与后续事项，便于下次迭代直接接着处理。\n\n需要重点说明的是入口合并后原有功能仍然可达，以及侧栏收起不会影响当前会话或配置页面。", "This round can be filed under navigation, interaction and collaboration. The delivery record keeps both the acceptance results and the follow-ups, so the next iteration can pick up directly.\n\nTwo points are worth stating: existing features are still reachable after the entry points were merged, and collapsing the sidebar doesn't affect the current conversation or settings page.")],
      ["user", lfT("加上验证结果和后续负责人，内容简洁一点。", "Add the verification results and who owns the follow-ups, and keep it brief.")],
      ["assistant", lfT("交付记录已整理：\n\n```markdown filename=迭代交付记录.md\n# 本轮交付记录\n\n## 已完成\n- 统一工作台与设置导航的宽度、边框和选中颜色。\n- 合并个人配置、工作区管理与执行机器入口。\n- 调整图标动效与按钮过渡，保持控件位置稳定。\n- 补齐会话搜索、归档与产物查看的操作闭环。\n\n## 验证结果\n- 桌面与移动端主要导航路径通过。\n- 设置收起和展开保留当前页面。\n- 会话内容、模型选择和项目上下文保持一致。\n\n## 后续事项\n- 林悦：补充手机键盘弹起时的操作记录。\n- 陈默：收集首次使用的反馈，确认说明文案。\n```\n\n本轮已完成项与后续负责人已分清，可以作为迭代交接依据。", "The delivery record is ready:\n\n```markdown filename=iteration-delivery-record.md\n# Delivery record for this round\n\n## Done\n- Unified the width, borders and selected colors of the workbench and settings navigation.\n- Merged the Personal settings, workspace management and runner entry points.\n- Adjusted icon animation and button transitions so controls stay in place.\n- Closed the loop on conversation search, archiving and artifact viewing.\n\n## Verification\n- The main navigation paths pass on desktop and mobile.\n- Collapsing and expanding settings keeps the current page.\n- Conversation content, model selection and project context stay consistent.\n\n## Follow-ups\n- Lin Yue: add notes on behavior when the phone keyboard opens.\n- Chen Mo: collect first-use feedback and confirm the help text.\n```\n\nCompleted items and follow-up owners are now separate, so this can serve as the hand-off for the iteration.")],
    ],
  },
];

export function createLocalConversations(user, model) {
  const now = Date.now();
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const elapsedToday = now - today.getTime();
  const userId = user?.id ?? 0;
  const authorName = user?.chineseName || user?.loginName || lfT("我", "Me");
  return conversations.map((fixture, index) => {
    const updated = index < 6
      ? today.getTime() + elapsedToday * (12 - index) / 12
      : yesterday.getTime() + (today.getTime() - yesterday.getTime()) * (18 - index) / 24;
    const gap = index < 6 ? Math.min(90_000, elapsedToday / 48) : 90_000;
    const created = updated - (fixture.messages.length - 1) * gap;
    return {
      id: `local-preview-${fixture.id}`,
      local: true,
      title: fixture.title,
      userId,
      projectId: "",
      model: model || "",
      archived: false,
      readOnly: false,
      participants: [{ id: userId, name: authorName }],
      generationStatus: "completed",
      createdAt: new Date(created).toISOString(),
      updatedAt: new Date(updated).toISOString(),
      messages: fixture.messages.map(([role, content], messageIndex) => ({
        role,
        content,
        createdAt: new Date(created + messageIndex * gap).toISOString(),
        ...(role === "user" ? { authorId: userId, authorName } : {}),
        ...(role === "assistant" && messageIndex === 1 && fixture.steps ? {
          activity: fixture.steps.map((text, stepIndex) => ({
            kind: "status",
            text,
            at: new Date(created + gap * (0.2 + stepIndex * 0.2)).toISOString(),
          })),
        } : {}),
      })),
    };
  });
}
