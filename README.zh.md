# dsh-vendor-quota（厂商额度汇总）

[![CI](https://github.com/miaomiao-r1/dsh-vendor-quota/actions/workflows/ci.yml/badge.svg)](https://github.com/miaomiao-r1/dsh-vendor-quota/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

在模型选择下拉的根菜单里加一块只读的额度面板：每个厂商一行，显示该厂商**所有账号剩余积分之和**、参与汇总的账号数，以及即将过期的积分。任何插件都可以在运行时通过 `ctx.vendorQuota` 注册服务添加自己的厂商行——内置的四家适配器只是起点。

[English README](README.md)

![厂商额度面板](dev/screenshots/panel.png)

## 它出现在哪里

打开输入框左侧的模型下拉，根菜单中「模型」「推理强度」两行之后、「启用智能体团队协作」之前。这一段用官方插槽 `conversation.input.model.options` 注册，不接管宿主的模型选择器：搜索、键盘导航、推理强度、勾选标记仍然由宿主负责。DSH 升级后如果移动或移除该插槽，面板可能不再显示；模型选择器本身的控件仍由宿主实现。

## 数字从哪来

每个数据源是声明式注册表中的一条（`{ id, label, read() }`）。面板出生时自带的四家连接器作为内置条目；其他插件通过开放服务注册自己的数据源，零改动即可显示。只读本机已经运行的连接器插件自己提供的 HTTP 接口，不直接访问厂商上游，不新增任何凭据，也不修改厂商或账号数据。唯一的本地持久化是下文「隐私」说明的额度快照。

### 添加自己的数据源（插件作者）

`ctx.vendorQuota` 是一个 cordis 服务，所以用它的插件要声明依赖，注册也会跟着自己的生命周期一起撤销：

```js
export default {
  inject: ['vendorQuota'],          // 面板需先加载
  apply(ctx) {
    ctx.effect(() => ctx.vendorQuota.register({
      id: 'my-vendor',              // 唯一；重复 id 会替换旧条目
      label: '我的厂商',              // 显示为该行的名称
      read: async signal => [       // 每账号一行；超时会通过 signal 取消
        { credits: 12.5, expiring: 1.5 },
        { credits: 3 },
      ],
    }), 'my-plugin: vendor quota source')
  },
}
```

effect 返回的就是注销函数，所以停用或卸载你的插件时这一行会自动消失，不需要自己写清理代码。读不到 `credits` 的行计为账号但不计入总额。激活之后的注册会在下一次刷新（菜单打开超过 30 秒阈值、45 秒自动刷新或点刷新按钮）生效。

`read()` 被拒时怎么显示，取决于它抛出的错误里带的 `status`（内置适配器就是这么做的）：

| 结果 | 面板表现 |
| --- | --- |
| 正常返回 | 显示该行与汇总数字 |
| 抛出 `status: 404` | 视为「连接器没装」：不出行、不报错 |
| 抛出 `status: 401` / `403` | 归入「未登录」，并列出是哪一家 |
| 其他拒绝，或超过 8 秒没响应 | 在同一个 8 秒预算内重试一次，仍失败则点名写进失败行 |

以前成功读到过的数据源，之后某一轮失败时保留上次的数字：该行仍然显示，变灰，悬停会说明这个数字是什么时候读到的。只有从来没读到过的厂商才计入失败。

### 不覆盖的范围

DeepSeek 官方账户通道和自配通道（自定义 API key、网关）：DSH 宿主没有通过任何本插件可读的 API 暴露它们的余额，因此不显示。

| 显示名 | 数据源 | 取哪个字段 |
| --- | --- | --- |
| Trae | `/plugins/dsh-connect-trae/usage?region=cn` | `pool.accounts[].credits`、`expiringSoon` |
| Trae Global | 同上，`region=ai` | 同上 |
| CodeArts | `/api/codearts/status` | `creditsByAccount[].credits.credits.total.remain`、`total.expiring` |
| WorkBuddy | `/plugins/dsh-connect-workbuddy/account-credits?region=cn` | `accounts[].credits`、`expiringSoon` |
| WorkBuddy Global | 同上，`region=global` | 同上 |
| Qoder | `/plugins/dsh-connect-qoder/account-credits?region=global` | `[].credits` |
| Qoder CN | 同上，`region=cn` | 同上 |

WorkBuddy 特意不读 `usage` 接口：它 `pool.accounts[]` 里的 `credits` 在国际区常常缺省，只有 `account-credits` 对每个账号都给余额。

某个厂商没登录、没装对应插件、或接口答非所问时，那一行直接不显示；一个都没读到而且没有失败时，整块面板不渲染，菜单里不会出现空框。

账号数显示为 `n 账号`；如果其中有的账号这次读不到余额，显示为 `已读到/总数 账号`，总额只累加读到的那些——这样「总量偏小」有可见原因，而不是悄悄少算。

## 安装

**前置条件**：本插件是连接器插件之上的只读汇总器，请先安装并登录对应的连接器：dsh-connect-trae、dsh-connect-codearts、dsh-connect-workbuddy、dsh-connect-qoder。

**方式 A —— 本地目录（开发模式）**：

```
plugin_manager({ action: "install_bundle", target: "<本仓库路径>/dsh-vendor-quota" })
```

本地目录安装是符号链接：改这里的代码，重启应用即生效，无需重装。

**方式 B —— GitHub**：

```bash
dsh plugin add https://github.com/miaomiao-r1/dsh-vendor-quota
```

## 刷新

插件加载时先读一轮并留在内存里（另存一份到 `localStorage`，整页刷新后也还是热的），所以第一次打开菜单通常已经有数字。之后的行为是：打开菜单时，若这份快照还不到 30 秒就不重新请求；超过 30 秒才在后台重读，旧数字一直显示到新数字到达，全程不会出现「读取额度…」。面板右上角有「刷新」可以立即重读。另外每 45 秒自动刷新一次，但页面处于后台（`document.visibilityState === 'hidden'`）时跳过。这个定时器属于面板组件，所以只在菜单打开且页面可见时运行；菜单关闭时不做任何轮询。

宿主每次关闭菜单都会卸载这个插槽条目，因此快照放在模块作用域里而不是组件 state 里——否则每点开一次菜单，都要重新等这 7 个厂商接口。并发读会合并成同一轮：插件加载时的预读和随后打开菜单只会发出一组请求。

## 隐私

- 只读同源本地接口——即各连接器插件自己已在提供的那几个。
- 不请求任何厂商上游；本插件不存储、不读取、不传输任何凭据。
- 唯一的持久化是 `localStorage` 里的额度快照（厂商名、总额、时间戳）。

## 已知限制

- 这一块是宿主菜单里的一个插槽条目，位置固定在「模型 / 推理强度」两行之后，无法插到这两行之上，也无法把额度写进厂商分组标题右侧——那个位置由宿主组件自己渲染，没有插槽。
- CodeArts 的 `/api/codearts/status` 一次回答约 13 KB、耗时约 1 秒，比其他厂商慢；每轮读取会等所有厂商请求结束后才统一更新各行，因此较慢的 CodeArts 响应会延迟整轮更新——但不会超过单个数据源的上限：8 秒内没答复的源会被丢弃并计入失败，一个卡住的连接器不会冻住整块面板。
- 只汇总「剩余积分」，不做积分到金额的换算，也不预估还能跑多少次请求。
- 按厂商合并，不区分账号是否已被隔离（quarantined）、是否已过期：只要接口还报余额，就计入合计。

## 开发

```bash
git clone https://github.com/miaomiao-r1/dsh-vendor-quota.git
cd dsh-vendor-quota
npm test        # 离线测试：真实 / 空 / 恶意载荷三套场景
```

测试桩（`dev/vq-test.mjs`）会替换模块加载器、React 与 fetch，渲染插槽条目的整棵树并断言菜单将显示的文本。`dev/fixtures/` 下的样本全部为合成数据。

## 贡献

欢迎提交 issue 与 PR，见 [CONTRIBUTING.md](CONTRIBUTING.md)。参与即表示同意遵守 [行为准则](CODE_OF_CONDUCT.md)。

## 许可

[MIT](LICENSE) © miaomiao-r1
