# BNDS 校园墙：日常更新、回滚和排错

适用于按默认拓扑部署的实例（`wall.example.com` 是示例域名，请换成自己的域名）：Linux、应用目录 `/opt/campus-wall`、服务名 `campus-wall`、运行用户 `campus`，Caddy 转发到 `127.0.0.1:3081`。这是**以后每次更新**用的手册，不是首次部署说明。例行更新不需要重装 Node 或 Caddy，也不需要修改 DNS、证书或防火墙。

**顺序：上传并校验 → 停服 → 完整备份 → 解包与安装 → 启动与验收。** 任何一步失败都不要继续下一步。升级包应已包含构建好的前端；服务器不再执行 `npm run build`。不要运行 `db:reset`，也不要把本地演示数据库或配置复制到线上。

## 1. Windows：上传本次升级包

在**自己电脑的 PowerShell** 中切换到升级包所在目录。下面统一用 `项目包.tgz` 作示例：可以先把本次下载的包重命名为 `项目包.tgz`（保留 `.tgz` 后缀），也可以把 Windows 和 Linux 命令里的 `项目包.tgz` 都替换成本次实际文件名。

**先校验本地文件。** 对照本次发布的 SHA256，不要沿用上一次的值；不一致就先别上传。

```powershell
Get-FileHash -LiteralPath '.\项目包.tgz' -Algorithm SHA256
```

**再上传。** 先把 `operator`、`203.0.113.10` 和密钥路径替换为你的登录账号、服务器地址和本地私钥路径。整条 `scp` 命令一次复制执行，最后的服务器地址不能另起一行。终端自动折行不影响执行。

```powershell
scp -i "$env:USERPROFILE\.ssh\example-key" '.\项目包.tgz' 'operator@203.0.113.10:~/'
```

**确认上传到 100% 且没有报错，再单独登录服务器。** SSH 登录成功不代表文件已经上传。

```powershell
ssh -i "$env:USERPROFILE\.ssh\example-key" operator@203.0.113.10
```

如果你已经在云控制台的服务器终端里，不必再从里面 SSH 到自己。如果包已经上传到 `/tmp`，下文把 `release` 改成那个实际路径即可，不必重传。

## 2. Linux：停服前检查

在**服务器终端**先确认文件存在并校验 SHA256。这里的文件名必须和刚刚上传的文件一致：

```bash
release="$HOME/项目包.tgz"
ls -lh "$release" && sha256sum "$release"
```

只有文件存在且哈希一致，才继续检查压缩包和磁盘空间：

```bash
tar -tzf "$release" >/dev/null && tar -tzf "$release" | sed -n '1,25p'
df -h /opt /var/backups
sudo du -sh /opt/campus-wall
```

- 服务器的 SHA256 应与本次发布值一致；如没有单独发布值，至少与 Windows 算出的值一致。只使用你确认来源的包。校验不符就重新上传，别停服或解包。
- 官方升级包应包含 `package-lock.json`、`server/src/`、`web/dist/index.html`，不应包含线上环境配置、数据库、上传文件或 `node_modules`。大小或内容异常就停下来核对。
- 本流程默认数据库和上传文件都在 `/opt/campus-wall/server/data`，线上配置在 `/opt/campus-wall/server/.env`。如果改过 `DATA_DIR`、`DB_PATH`、`UPLOAD_DIR`、`WEB_DIST` 或 systemd 的路径，先确认实际位置，确保备份和回滚覆盖这些路径，再继续。不要把配置内容发到聊天里。
- 预留完整备份和安装新依赖的磁盘空间。涉及数据库迁移的版本，建议先在隔离环境用备份副本演练。

## 3. Linux：先停服，再做可回滚的备份

备份整个应用目录（包括旧代码、旧前端、旧依赖、SQLite、上传文件和线上配置），这样回滚时不必临时从 npm 下载旧依赖。备份留在网站目录之外，仅 root 可读。**不要先在线打包 SQLite 和上传文件，再停服务。**

```bash
sudo systemctl stop campus-wall &&
sudo sh -eu <<'SH'
umask 077
install -d -o root -g root -m 0700 /var/backups/campus-wall
backup=$(mktemp /var/backups/campus-wall/pre-update.XXXXXXXX.tgz)
tar -czf "$backup" -C /opt campus-wall
manifest=$(tar -tzf "$backup")
for entry in server/.env server/data/campus-wall.db server/src/index.js web/dist/index.html; do
  printf '%s\n' "$manifest" | grep -Fx "campus-wall/$entry" >/dev/null
done
printf '备份成功：%s\n' "$backup"
SH
```

**记下输出的完整路径。** 只有看到「备份成功」才继续。如果备份失败且还没解包或安装新版，处理磁盘或权限问题；要恢复对外服务，可启动未更改的旧版。备份含学生资料和密钥，不放网盘公开链接，不发到聊天；需要离机存档时使用加密存储。之前在服务运行时打的包可以保留，但不能当作已验证的一致备份。

## 4. Linux：解包、安装、启动

与上一步使用同一个终端（否则重新设置 `release`）。下面用 `&&` 串联，前一步失败时不会继续启动服务。部署目录应和当前部署一样由 `campus` 可写；依赖安装不使用 root。

```bash
sudo -u campus tar -xzf - -C /opt/campus-wall < "$release" &&
sudo install -d -o campus -g campus -m 0700 /var/cache/campus-wall-npm &&
sudo -u campus -H bash -c \
  'cd /opt/campus-wall && npm ci --omit=dev --cache /var/cache/campus-wall-npm' &&
sudo systemctl start campus-wall
```

`--cache` 指定服务账户可写的缓存目录：`campus` 的 `HOME` 可能是不存在的 `/home/campus`。以后不要省掉它。升级包里的部署配置只是文件，不会替换系统正在使用的 Caddy 或 systemd 配置；如果某个版本明确要求更改这些配置，按当次发行说明额外备份和操作。

## 5. Linux + 浏览器：验收

```bash
systemctl is-active campus-wall
curl -fsS http://127.0.0.1:3081/api/health
curl -fsS https://wall.example.com/api/health
```

应看到 `active`，两个接口都应返回 `"ok":true`。再打开网站，按 `Ctrl + Shift + R` 强制刷新，登录确认新版入口和本次修改可用；至少看一次普通账号和管理员页面。交易测试只用测试账号和模拟支付，不上传真实证件或付款资料。**健康检查通过不代表新版功能已验收。**

## 6. 常见错误怎么处理

| 现象或报错 | 怎么判断、怎么做 |
| --- | --- |
| `EACCES ... mkdir '/home/campus'` | npm 默认缓存不可写。用第 4 步的 `/var/cache/campus-wall-npm`，以 `campus` 身份重新运行 `npm ci`。不用建立整个 `/home/campus`、给目录 `777` 或用 root 跑 npm。 |
| `TAR_ENTRY_ERROR ENOENT`、`cleanup ... ENOTEMPTY` | 依赖解包或清理出现异常，不等于升级包损坏。先看 npm **最后的错误和退出状态**。若同时出现 `/home/campus` 的 `EACCES`，先修缓存再重装。不并行运行多个 npm 安装。如果修好缓存后仍以这些错误退出，检查磁盘、inode 和目录权限，不要启动半安装的版本。 |
| `Unknown global config "python"` | 这是 npm 警告；如果安装最后成功，可忽略，不必修改全局配置。 |
| `usage: scp ...`，下一行提示 `operator@…:~/` 无法识别 | 上传命令被拆开了。在 Windows PowerShell 重新执行第 1 步的完整 `scp` 单行命令，再单独执行 `ssh`。 |
| `sha256sum: ... No such file or directory` | 文件没传成功，或 `release` 中的包名与上传的文件名不一致。先核对文件名和上传位置；找不到文件就不要停服。 |
| `Permission denied (publickey,...)` | 是 SSH 认证问题，不是应用或 npm 出错。用 **Windows PowerShell** 执行第 1 步，确认账号和 `-i` 指定的密钥正确。已在云控制台终端且服务器上已有校验过的包，可直接继续。不要上传或分享私钥。 |
| `curl.exe: command not found`、`nslookup: command not found` | 服务器 Linux 用 `curl`（不带 `.exe`）。查域名可在自己电脑用 `Resolve-DnsName wall.example.com -Type A`；服务器可试 `getent ahostsv4 wall.example.com`。 |
| `502 Bad Gateway`，且本机 `3081` 也不通 | 优先查 Node 服务日志（见下）。若有 `ERR_MODULE_NOT_FOUND`，先确认 npm 安装是否成功。不要先重装 Caddy，也不要把 `3081` 对公网开放。 |
| 本机 API 正常，但域名打不开或 HTTPS 失败 | 查 Caddy 状态和日志；确认域名 A 记录仍指向服务器公网 IP、云安全组放行 TCP `80/443`。普通代码更新不应要求重新申请证书。 |
| `Production refuses a demo-seeded database`、已知默认密码被拒绝，或 SQLite 迁移失败 | 不要清库、删种子标记、放宽生产限制或改成开发模式。保全故障现场，使用当次已验证备份回滚，或在隔离环境排查。 |
| 页面正常，但登录后立刻掉线 | 通过 HTTPS 域名登录，并在服务器上核对 `APP_ORIGINS=https://wall.example.com`、`COOKIE_SECURE=true`，以及已有的本机受信反代配置 `TRUST_PROXY=true`。不要通过关闭安全 Cookie 来绕过。 |

常用诊断（服务器终端）：

```bash
sudo systemctl status campus-wall --no-pager -l
sudo journalctl -u campus-wall -n 60 --no-pager
sudo systemctl status caddy --no-pager -l
sudo journalctl -u caddy -n 40 --no-pager
df -h /opt /var/cache /var/backups
df -i /opt /var/cache /var/backups
ls -ld /opt/campus-wall /opt/campus-wall/node_modules /var/cache/campus-wall-npm
```

需要求助时，贴第一条实质错误和最后约 20–40 行相关日志。先遮住密码、令牌、验证码、邮箱、学号等；不发送 `.env`、私钥或数据库。

## 7. 更新失败：从当次完整备份回滚

**旧代码、旧依赖和旧数据库应成套恢复。** 不要只降级代码，让旧程序接着用已经迁移的数据库。如果新版已经对外提供服务，恢复升级前备份会丢失升级后新增的帖子、账号、订单等写入；先告知用户并保留当前目录，再决定是否回滚。若只备份了数据库或备份是在运行时打的，这套命令不适用，不要盲目覆盖。

把 `backup` 的值改成第 3 步打印的确切路径。下面先检查归档可以读取并有关键文件，再停服务；保留当前目录，不做删除。仅适用于本手册的默认目录和没有另外修改 systemd/Caddy 配置的情况。

```bash
backup='/var/backups/campus-wall/pre-update.请替换为实际文件名.tgz'
sudo bash -eu -o pipefail -s -- "$backup" <<'SH'
backup=$1
manifest=$(tar -tzf "$backup")
for entry in server/.env server/data/campus-wall.db server/src/index.js web/dist/index.html; do
  printf '%s\n' "$manifest" | grep -Fx "campus-wall/$entry" >/dev/null
done
systemctl stop campus-wall
failed=$(mktemp -d /opt/campus-wall-failed.XXXXXXXX)
mv -T /opt/campus-wall "$failed/campus-wall"
printf '故障版本已保留在：%s/campus-wall\n' "$failed"
tar -xzf "$backup" -C /opt
systemctl start campus-wall
SH
```

恢复后重新做第 5 步。如果回滚解包或启动失败，不要删除保留目录或反复覆盖；保留路径和日志，检查磁盘、归档完整性或配置。故障目录和备份都含敏感数据，验证完成后按站点的备份保留规则处理。

## 8. 每次上线记录（复制一份，填完存档）

```text
日期和时间（北京时间）：
版本 / 变更摘要：
升级包文件名与 SHA256：
停机起止时间：
升级前备份路径：
本机 API / 公网 API / 浏览器验收：
遇到的错误及解决方法：
最终结果：上线成功 / 已回滚 / 待处理
```

恢复依赖安装：如果升级包已经校验、解包，但 npm 尝试在 `/home/campus` 创建缓存并报 `EACCES`，先停止 `campus-wall`，然后按第 4 步从 `sudo install -d` 开始重装依赖并启动，再做第 5 步；不必重新上传或解包。不要把已经覆盖过的目录当作本次的升级前备份。是否成功上线以实际验收为准。
