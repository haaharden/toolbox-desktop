# Toolbox · Windows + Android

双端开发分支 `unified`。开发和发布请使用不同的检出目录，保留现有应用标识、签名、安装路径和更新源。历史版本仍在 Git 中。

[Windows 开发说明](desktop/README.md) · [Android 开发说明](mobile/README.md) · [新工作区与同步格式](desktop/contract/workspace-v2.md)

## 日常使用

左上角点击 **Toolbox** 切换「待办」或「笔记」。电脑可用 Alt+1 与 Alt+2。输入和编辑先保存到本机。

- **待办**　输入一行，回车添加。直接点击文字修改，拖动行首手柄排序。勾选后进入折叠的「已完成」，取消勾选恢复。误删时可立即撤销。
- **笔记**　在目录中自定义文件夹与子文件夹。点文件夹右边的菜单可改名、移动或删除空目录。选择目录，再新建笔记或导入文稿。规划按普通文件夹展示，全量显示该文件夹内的文档。
- **写作与整理**　编辑器支持标题、强调、引用、列表、代码、图片和表格。右上角可切换阅读排版、移动笔记、查看历史、导出 Markdown 或 HTML。回收站中的笔记能恢复。手机上用文稿左上角的目录按钮展开侧栏。
- **设置**　连接 Google Drive 后分别开启待办和笔记同步。两台设备可核对账号显示的核对码。同步前请确认本机资料属于准备连接的账号。断开账号不会抹除本机内容。完整备份包含记录、历史、内嵌图片、附件、偏好及迁移清单，导出后请妥善保管。

## 升级旧版

1. 保留每台设备的本机文件和旧云端数据。旧版的本机改动可能尚未传到其他设备。请先核对各端，避免在升级过程中继续使用旧版编辑。
2. 首次打开会备份并自动整理本机旧资料。遇到异常会保留原件并显示迁移预览。在「设置 → 整理旧版记录」可以重新检查。需要补充旧云端资料时，先连接账号，再选「从旧版 Google Drive 补充」，按需选择来源。此步骤只读取已选的旧分组。
3. 可在设置中查看导入清单、停用的旧提醒和缺件提示。迁入后旧版遮挡的文字会出现在本机列表与搜索中。内容按来源整理为普通文稿，历史流水可作为归档附件保存。原始资料和旧版执行规则保留在旧存储或备份中。新应用不执行旧提醒、专注限制、加分、拍照采集或 Dot 命令。
4. 导入后可在同一入口导出清单并检查异常。补齐缺件可以重试。预览和确认导入都不会主动开启同步。原来仅本机的记录需要在「管理仅本机记录」单独允许参与同步，也可在单篇笔记的菜单中允许同步。
5. 在新库中导出一份完整备份。恢复备份会替换当前工作区并关闭同步。外部已经配置的自动化由相应服务管理。

## 源码导航

- 两端共享的离线界面、编辑器、数据规则和迁移器在 `desktop/workspace-v2/`。改这里后在根目录执行 `npm run sync` 并审查两个渠道的改动。Android 独立构建使用 `mobile/app/src/main/assets/workspace-v2/` 中的同版副本。
- 宿主代码在 `desktop/apps/host/src/main/workspace*.ts` 和 `mobile/app/src/main/kotlin/com/self/toolbox/Workspace*.kt`。窗口、文件选择、原子替换、账号和更新由各平台处理。
- 旧插件源码、以前的分组契约和样本用于迁移核对和历史回归测试。新版运行入口不启动旧插件。旧版功能定位见 [历史代码地图](AGENTS.md)。

## 开发

```sh
git clone -b unified --single-branch https://github.com/haaharden/toolbox-desktop.git toolbox-unified
cd toolbox-unified
npm ci --prefix desktop
npm run check
npm run verify
```

使用 Node 24、Git、JDK 17 和 Android SDK 36（配置 ANDROID_HOME 或 mobile/local.properties）。首次需按平台文档准备 Gradle 依赖缓存。根目录无 npm 安装依赖。单端仍能独立构建。

- `npm run check` 只读比对应用资源、契约、样本和生成代码。跨平台基础向量已纳入 [golden/cases](desktop/contract/golden/cases/)；不需要根目录外的第三份文件才能查出双端漂移。
- `npm run sync` 更新离线应用副本和登记的规则，不传输用户数据。改其他契约需明确改两份。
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
