# 部署校园墙

`wall.example.com` 是示例域名，请在命令和模板中替换为你自己的站点域名。域名和 DNS 服务本身不提供运行 Node 的环境；这个项目需要一台能长期运行 Node、并且有持久磁盘的机器，例如 Linux VPS。

推荐配置：

- Ubuntu 24.04 LTS
- 1 vCPU / 1 GB RAM（构建时建议临时 1 GB swap）
- 选择节点时，请确认当地的域名备案要求以及服务器可对外开放 80/443。

如果使用托管平台，必须确认它同时支持：常驻 Node 进程、持久磁盘、自定义域名。纯静态托管或无状态 Serverless 会丢失 SQLite 数据。

## 1. DNS

在域名服务商控制台管理 DNS，例如在 `example.com` 的区域中添加：

| 类型 | 主机记录 | 值 | TTL |
| --- | --- | --- | --- |
| A | `wall` | 服务器公网 IPv4 | 300 |

如果服务器有 IPv6，再添加一条 AAAA。如果 DNS 区域本身就是你的站点域名，则主机记录用 `@`。

验证：

```bash
dig +short wall.example.com
```

返回服务器 IP 后再继续。DNS 没生效时 Caddy 申请证书会失败。

## 2. 安装运行环境

SSH 登录服务器后：

```bash
sudo apt update
sudo apt install -y curl ca-certificates ufw sqlite3

# Node.js 24
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs

# Caddy：Ubuntu 24.04 官方源可直接安装
sudo apt install -y caddy
```

如果 `caddy` 包不存在，按 [Caddy 官方安装文档](https://caddyserver.com/docs/install) 添加软件源。

创建运行用户和目录：

```bash
sudo useradd --system --create-home --home-dir /opt/campus-wall \
  --shell /usr/sbin/nologin campus || true
sudo mkdir -p /opt/campus-wall
sudo chown -R campus:campus /opt/campus-wall
```

## 3. 上传代码

在 Windows 的项目 Git 仓库根目录执行。只打包已审查的源代码提交，不要直接打包工作目录；先确认提交中没有任何本地配置、数据或图片。将 `operator@203.0.113.10` 替换为自己的 SSH 登录账号和服务器地址（账号需有 `sudo` 权限）。

```powershell
$archive = Join-Path $env:TEMP 'campus-wall.tgz'
git archive --format=tar.gz --output=$archive HEAD
if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
scp $archive 'operator@203.0.113.10:/tmp/'
```

请勿把填写后的 `.env`、名册或数据库添加到源代码提交中。

在服务器上解压：

```bash
sudo tar -xzf /tmp/campus-wall.tgz -C /opt/campus-wall
sudo chown -R campus:campus /opt/campus-wall
sudo install -o campus -g campus -m 0700 -d /opt/campus-wall/server/data
```

## 4. 配置环境变量

```bash
# 仅首次部署执行 install；升级时不要覆盖现有配置。
sudo install -o campus -g campus -m 0600 /opt/campus-wall/server/.env.example /opt/campus-wall/server/.env
sudo -u campus nano /opt/campus-wall/server/.env
```

至少确认这些值：

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=3081
APP_ORIGINS=https://wall.example.com
COOKIE_SECURE=true
TRUST_PROXY=true
SEED_DEMO=false
ADMIN_STUDENT_ID=
ADMIN_REAL_NAME=
ADMIN_PASSWORD=
MAIL_MODE=disabled
DEV_EMAIL_CODES=false
```

说明：

- `HOST=127.0.0.1` 让外网只通过 Caddy 访问 Node；防火墙不开放 3081。仅在确认单个本机受信反向代理时启用 `TRUST_PROXY=true`；不要在同机运行不可信客户端或转发端口。`APP_ORIGINS` 只填准确的 HTTPS 源（不带尾部 `/`、路径或通配符）。
- 首次启动前填入真实的管理员学号、姓名和唯一随机密码（16–128 字符，推荐密码管理器生成至少 24 字符）。生产只创建管理员，不写入演示数据。启动后可从 `.env` 删除 `ADMIN_PASSWORD`；修改环境变量不会修改已有密码。
- 注册无须邀请码；服务端仍核对学生名单中的学号和姓名，并拒绝重复注册。名单匹配无法证明是本人，管理员应使用获授权的名册，不要将名单公开。旧版中未绑定目标账号的历史申诉应请申诉人重新提交，不要直接批准。
- 生产邮箱功能默认关闭。仅在 `MAIL_MODE=webhook`、`MAIL_WEBHOOK_URL` 是配置正确的受信 HTTPS 邮件网关时启用。网关接收 `POST` JSON（`to`、`subject`、`text`、`code`、`purpose`），应实施鉴权、限制访问，且不要记录请求体。可设 `MAIL_WEBHOOK_TOKEN` 作为 Bearer token；不跟随跳转。可为 `EMAIL_OTP_SECRET` 生成独立的至少 32 字符随机值，否则重启会使未使用的验证码失效。生产不会将验证码写到应用日志或响应。
- 不要把开发数据库复制到生产。升级前先停服并备份。若旧库有种子数据，服务拒绝启动：请保持该库离线，只迁移审核后的真实数据到干净库，切勿只删除种子标记。若拦截到已知默认凭据，先在离线维护环境重置该凭据、撤销会话并检查日志，再上线。没有发现种子标记或默认凭据不代表旧库没有风险。不要对生产运行 `db:reset`。

## 5. 安装依赖并构建

```bash
sudo -u campus -H bash -c \
  'cd /opt/campus-wall && npm ci && npm run build'
```

1G 内存构建如果被 OOM 杀掉，先临时加 swap：

```bash
sudo fallocate -l 1G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
```

也可以在本机构建好，只上传 `web/dist`，服务器上只执行 `npm ci --omit=dev`。

## 6. 启动 Node 服务

```bash
sudo cp /opt/campus-wall/deploy/campus-wall.service /etc/systemd/system/campus-wall.service
sudo systemctl daemon-reload
sudo systemctl enable --now campus-wall
sudo systemctl status campus-wall
```

看日志：

```bash
journalctl -u campus-wall -f
```

确认本机 API 正常：

```bash
curl http://127.0.0.1:3081/api/health
```

## 7. 配置 Caddy 和 HTTPS

```bash
sudo cp /opt/campus-wall/deploy/Caddyfile /etc/caddy/Caddyfile
sudoedit /etc/caddy/Caddyfile  # 将 wall.example.com 换成实际站点域名
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && sudo systemctl reload caddy
```

`Caddyfile` 内容就是：

```caddyfile
wall.example.com {
	encode zstd gzip
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:3081
}
```

Caddy 会自动申请并续期证书。首次申请要求：

- `wall.example.com` 已解析到这台服务器
- 安全组/防火墙放行 80 和 443
- 没有其他程序占用 80/443

防火墙：

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

## 8. 验收

```bash
curl -I https://wall.example.com
curl https://wall.example.com/api/health
```

浏览器打开 <https://wall.example.com>，检查：

- 未登录只能看到头图、登录引导和免责声明
- 配置的管理员能使用密码登录并进入 `/admin`；不要在终端、截图或聊天中粘贴管理员密码
- 发帖、评论、点赞、收藏、举报正常
- 手机宽度下布局正常

## 9. 更新、备份与日志

已上线的站点请按 [日常更新手册](<UPDATE.md>) 操作：上传并校验、停服备份、安装生产依赖、验收；手册也包含排错、回滚和更新记录模板。

数据目录及数据库父目录必须为服务账户专用（POSIX `0700`）；已有数据库和 SQLite `-wal`、`-shm` 等文件应为 `0600`，已有上传文件也应为 `0600`。升级旧安装时，先停服核对真实路径和权限。不得将数据、备份或敏感配置放进 `WEB_DIST`、Caddy 静态目录或公开网盘。备份含个人资料和身份申诉材料，外置备份应加密、限权并按保留周期清理；在隔离环境定期验证成对恢复。恢复时先停服，将现有数据库及 SQLite 伴随文件、上传目录一起保全到其他受限位置，不要让旧的 `-wal` 与恢复后的数据库混用。秘密配置如需备份，应单独加密保管。

## 安全问题反馈入口

确定有人值守的邮箱后，填写 [security.txt 模板](<security.txt.example>) 的 `Contact` 和 UTC `Expires`，并将 `Canonical` 中的示例域名换成站点正式域名。将完成的文件存到 `/var/www/campus-security/security.txt`，确保 Caddy 可读该文件。把下面的两个 `handle` 块放在站点配置里，替换原有的 `reverse_proxy` 行：

```caddyfile
handle /.well-known/security.txt {
	rewrite * /security.txt
	root * /var/www/campus-security
	header Content-Type "text/plain; charset=utf-8"
	file_server
}
handle {
	reverse_proxy 127.0.0.1:3081
}
```

验证配置并重载后，访问 `https://wall.example.com/.well-known/security.txt`，确认返回纯文本而不是首页。到期前更新日期并定期验证邮箱。不要发布占位模板或内部审查报告。

## 常见问题

**Caddy 报证书错误**：先确认 DNS 的 A 记录指向本机、80/443 已放行，并且域名没有开 Cloudflare 代理。第一次上线建议先用 DNS only（灰云），证书成功后再考虑代理。

**502 Bad Gateway**：Node 没起来。`systemctl status campus-wall`、`journalctl -u campus-wall -n 100` 查看。

**页面能开但登录后立刻掉线**：检查 `APP_ORIGINS` 是否精确为 `https://wall.example.com`，`COOKIE_SECURE=true`，`TRUST_PROXY=true`，并且访问的是 HTTPS。

**邮箱验证码收不到**：生产模式下未配置可用 HTTPS webhook 就不启用验证码。检查邮件网关认证和投递情况，或注册时跳过邮箱绑定，之后使用昵称和密码登录。

**内存不够**：加 swap；或本地构建后上传 `web/dist`，服务器只装生产依赖。
