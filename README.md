# Toolbox · Windows + Android

这里是双端开发分支 `unified`。由 Windows 0.1.61、Android 0.2.34 两个正式提交合并，保留两条历史。两端共同改动在这里一起评审。**不要将本分支合入单端 main**。已有应用标识、签名、安装路径及更新源均不变。

- [Windows](desktop/)：Electron、React、TypeScript。[安装包](https://github.com/haaharden/toolbox-desktop/releases/latest)。
- [Android](mobile/)：Kotlin、Compose。[安装包](https://github.com/haaharden/toolbox-mobile/releases/latest)。
- [代码地图](AGENTS.md) · [共享规则](desktop/contract/README.md) · [Drive 协议](desktop/contract/drive/sync-contract.md)。以代码为准，目前有 7 个可选分组；Zai 已归档。这里不放本机凭据、签名文件、私有数据或打包产物。

## 日常使用

两端从「今天」开始。输入标题即可记下待办，提醒按需设置。想法和 Dot 整理的结论保存在「思考」，按主题追加，随时可以转到今天。规划、反思、专注、文章、饮食、积分等入口放在「更多」。工作和生活视图继续按原有范围显示。

日常娱乐无需计时或兑换。主动开始的专注、单独设置的手机保护时段和已有提醒仍可使用。自动计分默认关闭，旧积分和历史记录保留。升级时建议双端一起更新，旧客户端仍可能执行旧规则。

在任一端「更多 → Dot」开启 Drive 收件箱并复制指令，手机可以独立接收。Windows 另有可选的本机接口。参见 [Dot 连接与使用](desktop/docs/dot.md)。

## 开发

```sh
git clone -b unified --single-branch https://github.com/haaharden/toolbox-desktop.git toolbox-unified
cd toolbox-unified
npm ci --prefix desktop
npm run check
npm run verify
```

使用 Node 24、Git、JDK 17 和 Android SDK 36（配置 ANDROID_HOME 或 mobile/local.properties）。首次需按平台文档准备 Gradle 依赖缓存。根目录无 npm 安装依赖。单端仍能独立构建。

- `npm run check` 只读比对所有契约、样本和生成代码。跨平台基础向量已纳入 [golden/cases](desktop/contract/golden/cases/)；不需要根目录外的第三份文件才能查出双端漂移。
- `npm run sync` 仅重新生成明确登记的规则和镜像，不是用户数据同步。改其他契约需明确改两份。
- `npm run verify` 在临时仓库测试渠道投影，再跑契约、Android 本地单测与 Debug APK、Windows 类型/测试/构建/离屏 Electron、模拟 Drive 往返。不安装、不连接真实 Drive、不发版。Gradle 默认不常驻。

## 双端版本发布

1. 记录上次双端发布在 **unified** 的提交 SHA（首个基线 `98d77049dfa65147aa86d696542dcec1b01f9d7b`）。核对两端 main 没有独立变动。先评审、完成全量验证、提交源码。保留必要的迁移、恢复和新旧端互通检查。
2. `npm run bump` 预览，`npm run bump -- --write` 只在干净工作树上执行。检查桌面 7 个文件和 Android 版本名/代码，单独提交。若中断，先检查差异，不能再叠加升版。
3. 发布机另备同一父目录下名为 desktop、mobile 的两个单端 main 检出（不是本仓子目录）。对这两个渠道仓库先检查，再同步已提交的子树：
   ```sh
   node tools/channel.mjs check <上次双端发布的完整SHA> <渠道共同父目录>
   node tools/channel.mjs stage <上次双端发布的完整SHA> <渠道共同父目录>
   ```
   两边均预检通过才开始暂存。仅应用已审查的子树差异，不复制整个工作区。逐端校验索引树；中断后可以用相同 SHA 重新执行。出现分叉、暂存冲突或受影响文件有本地编辑时停下并核对，不强制覆盖。提交不相关的本机文件之前须停下，不能用 git add -A。
4. 分别在可信发布环境打包（Windows `npm run dist:win`，Android `gradlew.bat :app:assembleRelease`），确认安装包身份、摘要和清单。确认每个渠道暂存树等于 `git rev-parse HEAD:desktop` / `HEAD:mobile`（在 unified 运行）。核对远端未抢先更新后分别提交、打标、推送，发布前核验两个草稿的附件，发布后核对线上最新清单。各仓独立推送和发布不是跨仓原子操作；中断须核对实际状态再继续，不能强推、重复升版或覆盖旧标签。记录本次双端提交供下次发布使用。

## 本机恢复

由支持恢复中心的版本通过应用内更新时，安装前为已有业务目录建立本机恢复点；从更早版本或外部安装不触发。也可从全局设置进入恢复中心。恢复只切换本机待办插件目录，恢复前保留当前副本，恢复后需核对再继续云同步。它不包含账号、宿主设置、Android 独立用量库和专注状态，不是整机或云端备份。不要卸载或清空应用数据。
