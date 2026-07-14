
<div align="center">

<img src="./logo.png" alt="XHAUS Logo" width="120" />

# XHAUS

### 本地优先的私人 AI 管家工作区

**融合可编辑人格、长期记忆、技能编排、结构化任务管理与可验证 GUI 执行，  
让 AI 从一次性问答工具，转变为能够长期理解用户并协助完成任务的私人管家。**

<br />

[![Web](https://img.shields.io/badge/产品-网页端-ff7f73?style=flat-square)](./XHAUS_WEBPAGE)
[![Mini Program](https://img.shields.io/badge/产品-微信小程序-ff9f68?style=flat-square)](./XHAUS_MINIPROGRAMM)
[![Runtime](https://img.shields.io/badge/运行时-Python%20%7C%20Node.js-875b43?style=flat-square)](#快速开始)
[![Agent](https://img.shields.io/badge/Agent-OpenClaw-875b43?style=flat-square)](#系统架构)
[![GUI](https://img.shields.io/badge/GUI-MobileGym-875b43?style=flat-square)](./mobilegym)
[![Deployment](https://img.shields.io/badge/部署-Local--First-5f8f76?style=flat-square)](#本地优先的数据架构)

</div>

---

## 项目简介

XHAUS 是一个面向个人长期使用场景构建的本地 AI Agent 工作区。

传统 AI 助手通常以对话为中心：用户提出问题，模型生成回答，交互结束后，大部分上下文、任务状态和用户偏好也随之消失。即使部分产品加入了记忆、工具调用或角色设定，这些能力往往仍然彼此割裂，用户难以理解 AI 记住了什么、为什么这样行动，以及任务是否真正完成。

XHAUS 尝试将这些能力整合为一套完整的私人 AI 管家系统：

```text
理解用户
   ↓
保持稳定人格
   ↓
形成结构化计划
   ↓
调用本地 Skill
   ↓
执行 GUI 任务
   ↓
验证执行状态
   ↓
沉淀长期记忆
```

用户可以在网页端或微信小程序中创建属于自己的私人管家，为其定义身份、语气、职责、行为边界和协作方式。管家能够持续参与对话、调用本地能力、管理复杂任务，并在用户确认后逐步形成长期记忆。

XHAUS 的目标不是增加一个新的聊天界面，而是探索一种更加个人化、透明、可控并适合长期协作的 AI Agent 产品形态。

---

## 我们解决的问题

### 1. AI 人格难以长期保持

许多 AI 产品中的角色设定只是一段临时提示词。用户看不到完整配置，也难以对角色行为进行持续维护。

XHAUS 将人格拆分为多份可编辑文件，使管家的身份、语气、工作原则和用户关系能够被查看、修改与长期保存。

### 2. 长期记忆缺乏用户控制

模型可能记住错误信息，也可能将暂时性的表达误判为长期偏好。

XHAUS 通过 Satellite 生成记忆提案。模型只负责整理证据和提出建议，是否写入长期记忆由用户最终决定。

### 3. 复杂任务被困在聊天记录中

行程规划、聚餐安排、预约和日程管理往往包含多个步骤。单纯使用聊天文本很难清晰表达任务进度、待确认事项和执行结果。

XHAUS 使用 App Fusion 将自然语言请求转化为结构化任务产物，使计划和执行状态始终可见。

### 4. Agent 执行结果难以验证

部分 Agent 在完成工具调用后，只会返回“任务已完成”，但用户无法确认界面是否真正发生了预期变化。

XHAUS 可以通过 MobileGym 执行和验证 GUI 任务，对操作轨迹与最终状态进行检查。

### 5. 私人数据依赖远程平台

长期记忆、人格、会话和任务信息具有较强的个人属性。

XHAUS 采用 Local-First 架构，将核心运行数据保存在本地用户目录中，并将源代码、配置和用户数据相互分离。

---

## 核心能力

| 模块 | 能力 |
| --- | --- |
| 私人管家 | 预设管家、自定义管家、头像、角色简介与个性化等待提示语 |
| 人格系统 | 管理身份、语气、职责、行为边界、协作规则与用户偏好 |
| 对话系统 | OpenClaw 对话、流式回复、停止生成、独立会话与历史记录 |
| 长期记忆 | 用户偏好、互动约定、记忆提案、审阅与显式应用 |
| App Fusion | 将自然语言需求整理为计划、路线、预约、日程和任务状态 |
| Skill 系统 | 本地 Skill 安装、编辑、启停、调用与用户级运行空间 |
| Satellite | 对话观察、证据整理、记忆提案、Skill 提案与生命周期管理 |
| Sand_box | 提供可控的模拟生活服务和本地能力验证环境 |
| GUI Agent | 接入 MobileGym，完成移动端 GUI 操作与状态验证 |
| 多端交互 | 同时支持网页端和微信小程序端 |

---

## 核心设计

### 人格即文件

每一位自定义管家都由四份独立的 Markdown 文件共同定义：

```text
IDENTITY.md  # 身份、职责、与用户的关系及能力边界
SOUL.md      # 语气、价值取向和表达风格
AGENTS.md    # 工作原则、工具使用和协作方式
USER.md      # 当前用户的偏好、习惯和互动约定
```

这种设计避免将所有角色信息隐藏在一段不可见的系统提示词中。

人格文件可以被直接阅读和修改，使管家行为具备：

- 可解释性
- 可编辑性
- 可维护性
- 可迁移性
- 长期一致性

除人格文件外，XHAUS 还会保存管家的头像、角色卡片、简介和回复前等待提示语，使界面中的角色体验与底层人格保持统一。

---

### Satellite：可审阅的长期记忆

Satellite 负责观察近期交互，并从中整理可能具有长期价值的信息。

其工作流程为：

```text
对话与任务记录
       ↓
   证据整理
       ↓
   信息评估
       ↓
生成记忆或 Skill 提案
       ↓
    用户审阅
       ↓
    显式应用
```

Satellite 不会直接修改用户的长期记忆。

用户可以查看提案内容及其依据，并选择接受、拒绝或修改后应用。通过这种方式，XHAUS 将模型的自动总结能力与用户对长期数据的控制权结合起来。

---

### App Fusion：从对话到任务状态

App Fusion 是 XHAUS 的结构化任务工作台。

当用户提出包含多个步骤的请求时，系统可以将自然语言需求整理为可查看的任务产物，例如：

- 任务计划
- 行程路线
- 餐饮安排
- 预约信息
- 日程事件
- 当前执行阶段
- 待确认事项
- 失败状态与恢复信息
- 最终结果摘要

用户仍然可以通过自然语言与管家交流，同时也能直接查看任务状态，而不必从长篇聊天记录中寻找关键信息。

---

### Skill：可扩展的本地能力

XHAUS 支持本地 Skill 的安装、编辑、启停和调用。

Skill 用于将管家的能力从语言生成扩展到具体工作流，例如：

- 信息整理
- 任务拆解
- 路线规划
- 日程生成
- 本地服务调用
- 生活任务模拟
- GUI 操作
- 个性化自动化流程

不同用户拥有独立的 Skill 状态和运行空间，避免用户之间的配置和数据相互影响。

---

### MobileGym：可验证的 GUI 执行

对于需要操作移动应用界面的任务，XHAUS 可以将任务交给 MobileGym。

MobileGym 提供模拟移动应用、任务环境和状态验证能力，用于检查：

- Agent 是否进入了正确页面
- 是否执行了预期操作
- 输入内容是否正确
- 界面状态是否发生变化
- 任务是否真正完成
- 失败发生在哪一个步骤

GUI Agent 的目标不只是自动点击，而是建立一条可以复现和验证的执行链路。

---

## 系统架构

```mermaid
flowchart TB
    User["用户"]

    subgraph Client["交互层"]
        Web["XHAUS 网页端"]
        Mini["微信小程序"]
    end

    subgraph Backend["服务层"]
        WebAPI["网页端后端\nNode.js"]
        MiniAPI["小程序后端\nNode.js"]
        Fusion["App Fusion\n结构化任务管理"]
    end

    subgraph Agent["Agent 运行层"]
        Runtime["XHAUS Runtime\n人格 · 对话 · Skill"]
        Gateway["OpenClaw Gateway"]
        Satellite["Satellite\n观察 · 评估 · 提案"]
    end

    subgraph Execution["执行层"]
        Sandbox["Sand_box\n模拟生活服务"]
        MobileGym["MobileGym\nGUI Agent 环境"]
    end

    subgraph Storage["数据层"]
        UserData["用户级运行数据\n会话 · 人格 · 记忆 · Skill · Fusion"]
    end

    User --> Web
    User --> Mini

    Web --> WebAPI
    Mini --> MiniAPI

    WebAPI --> Runtime
    MiniAPI --> Runtime

    Runtime --> Gateway
    Runtime --> Fusion

    WebAPI --> Satellite
    MiniAPI --> Satellite

    Fusion --> Sandbox
    Fusion --> MobileGym

    Runtime --> UserData
    Fusion --> UserData
    Satellite --> UserData
```

网页端与微信小程序端共享工作区根目录中的 XHAUS、Satellite 和 Sand_box 组件，不在不同产品目录中维护重复副本。

---

## 系统工作流程

### 管家创建与人格加载

用户选择预设管家或创建自定义管家。

系统加载对应的人格文件、角色卡片、头像和用户偏好，形成当前会话中的管家身份。

### 对话与需求识别

用户通过网页端或微信小程序发送消息。

对应后端将消息交给 XHAUS Runtime，由 Runtime 结合人格、记忆、Skill 和会话上下文组织请求，并通过 OpenClaw Gateway 完成模型调用。

### 任务结构化

当系统识别到复杂任务时，App Fusion 会将自然语言需求转换为结构化计划和组件状态。

任务不再只存在于聊天文本中，而是形成可以查看、更新和恢复的执行对象。

### 能力调用与执行

根据任务类型，XHAUS 可以调用：

- 本地 Skill
- Sand_box 模拟服务
- App Fusion 任务组件
- MobileGym GUI Agent 环境

### 状态记录与结果验证

任务执行结果会被写入对应的结构化产物。

对于 GUI 任务，系统还可以检查执行后的界面状态，判断目标是否真正达成。

### 长期信息沉淀

Satellite 根据近期对话和任务结果生成记忆或 Skill 提案。

只有在用户明确确认后，相关内容才会进入长期运行数据。

---

## 本地优先的数据架构

XHAUS 将项目源码与用户运行数据分离。

用户数据默认保存在类似以下结构的目录中：

```text
XHAUS_WEBPAGE/server_runtime/users/<user_id>/
├── conversations/     # 会话与聊天记录
├── personas/          # 管家人格和角色配置
├── memory/            # 用户长期记忆
├── skills/            # 用户 Skill 配置与状态
├── reports/           # Satellite 报告与提案
└── fusion/            # App Fusion 任务产物
```

这些数据包括：

- 管家人格修改
- 用户偏好
- 对话历史
- 记忆提案
- Skill 状态
- 结构化任务
- Satellite 报告

默认情况下，以上内容均作为本地运行数据保存，不属于项目源码。

敏感配置通过本地 `.env` 文件管理，包括 Gateway 地址、令牌、模型密钥和其他服务配置。

---

## 项目结构

```text
XHAUS-Project/
├── XHAUS_WEBPAGE/          # 网页端产品
│   ├── backend/            # Node.js API、会话、鉴权与 Agent 接口
│   └── README.md
│
├── XHAUS_MINIPROGRAMM/     # 微信小程序
│   ├── backend/            # 小程序 Node.js 后端
│   ├── cloudfunctions/     # 云函数与平台侧逻辑
│   └── README.md
│
├── XHAUS/                  # 核心管家运行时
│   ├── 人格模板
│   ├── Skill 管理
│   └── OpenClaw 连接
│
├── Satellite/              # 观察、评估、提案与反馈流水线
│
├── Sand_box/               # 模拟生活服务与动态沙盒 Skill
│
├── mobilegym/              # 移动 GUI 模拟器、应用与任务环境
│
├── docs/                   # 架构、测试与开发文档
├── docs-map.md             # 项目文档索引
├── logo.png
└── README.md
```

---

## 技术栈

| 层级 | 技术 |
| --- | --- |
| 网页端 | HTML、CSS、JavaScript |
| 微信小程序 | WXML、WXSS、JavaScript |
| 服务端 | Node.js |
| Agent Runtime | Python |
| Agent Gateway | OpenClaw Gateway |
| 人格与配置 | Markdown、YAML、环境变量 |
| 数据建模 | Pydantic |
| GUI Agent 环境 | MobileGym |
| 本地服务环境 | Sand_box |

---

## 快速开始

### 环境要求

运行 XHAUS 核心服务需要：

- Node.js `18+`
- Python `3.10+`
- npm
- 本地可访问的 OpenClaw CLI
- 本地可访问的 OpenClaw Gateway

运行 MobileGym 时建议使用：

- Node.js `22+`
- Python `3.11+`

---

### 1. 安装网页端依赖

```bash
cd XHAUS_WEBPAGE/backend
npm install
```

---

### 2. 安装 XHAUS Runtime 依赖

```bash
cd ../../XHAUS
python -m pip install -r requirements.txt
```

---

### 3. 安装 Satellite 依赖

```bash
cd ../Satellite
python -m pip install pydantic openai pyyaml
```

---

### 4. 配置环境变量

进入网页端后端目录：

```bash
cd ../XHAUS_WEBPAGE/backend
cp .env.example .env
```

Windows PowerShell：

```powershell
Copy-Item .env.example .env
```

根据 `.env.example` 填写本地配置，包括：

- `JWT_SECRET`
- OpenClaw Gateway 地址
- OpenClaw Gateway Token
- 模型服务配置
- 地图或搜索服务配置
- 恢复码相关配置

---

### 5. 启动 Sand_box

```bash
cd ../../Sand_box
./scripts/start-all.sh
```

---

### 6. 启动 OpenClaw Gateway

根据本地 OpenClaw 部署方式启动 Gateway，并确保网页端后端可以访问对应地址。

---

### 7. 启动网页端

```bash
cd ../XHAUS_WEBPAGE/backend
npm start
```

浏览器访问：

```text
http://127.0.0.1:3000
```

---

### 8. 启动微信小程序

安装并启动小程序后端：

```bash
cd ../../XHAUS_MINIPROGRAMM/backend
npm install
npm start
```

随后使用微信开发者工具打开：

```text
XHAUS_MINIPROGRAMM/
```

并将小程序 API 地址配置为本地后端地址。

---

### 9. 按需启动 MobileGym

```bash
cd ../../mobilegym
npm install
npm run dev
```

详细配置与任务说明请参阅：

- [MobileGym 中文说明](./mobilegym/README_zh.md)
- [MobileGym 数据许可](./mobilegym/LICENSE-DATA)
- [MobileGym 免责声明](./mobilegym/DISCLAIMER.md)

---

## 当前能力边界

XHAUS 当前是一个面向本地运行、比赛展示和 Agent 研究的完整原型工作区。

当前版本已经连接：

- 网页端
- 微信小程序端
- 自定义管家人格
- OpenClaw 对话运行时
- 用户级长期记忆
- 本地 Skill 系统
- Satellite 提案流水线
- App Fusion 任务工作台
- Sand_box 模拟生活服务
- MobileGym GUI Agent 环境

其中，Sand_box 提供的是模拟生活服务，不会执行真实支付、真实预约或真实通知。

Satellite 生成的内容需要经过用户确认后才能写入长期数据。

MobileGym 主要用于受控环境下的 GUI Agent 开发、验证与复现。

---

## 项目价值

XHAUS 将 AI 助手中常被独立讨论的多项能力整合到了同一套产品架构中：

```text
可编辑人格
+
用户长期记忆
+
本地 Skill
+
结构化任务管理
+
GUI Agent 执行
+
结果状态验证
```

这使私人 AI 管家不再只是一个拥有角色外观的聊天机器人，而是一个能够持续维护身份、理解用户、组织任务、调用能力并对执行过程保持透明的 Agent 工作区。

---

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [工作区文档索引](./docs-map.md) | 项目整体文档入口 |
| [网页端说明](./XHAUS_WEBPAGE/README.md) | 网页端开发与运行说明 |
| [微信小程序说明](./XHAUS_MINIPROGRAMM/README.md) | 小程序开发与运行说明 |
| [Satellite 说明](./Satellite/README.md) | 提案、反馈与生命周期管理 |
| [Sand_box 说明](./Sand_box/README.md) | 模拟生活服务与动态 Skill |
| [MobileGym 中文说明](./mobilegym/README_zh.md) | GUI Agent 环境与任务配置 |

---

<div align="center">

## XHAUS

**让 AI 拥有稳定的身份，理解长期的用户，并对每一次行动保持透明。**

**让每个人都拥有真正属于自己的私人 AI 管家。**

</div>

