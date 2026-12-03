# Blessing Code

使用授权码交付制码服务。客户端在 /，商家端在 /merchant。页面沿用 Blessing Hub 的暖白、灰绿和陶橙配色。

## 本地运行

需要 Node.js 24 或更新版本。

    npm install
    npm run dev

默认地址是 http://127.0.0.1:4173。首次运行可复制 .env.example 为 .env，并设置至少 14 位的随机 MERCHANT_PASSWORD。已有 .env 可直接使用，商家口令在该文件内。改配置后重启服务。

    npm test
    npm run build
    npm start

## 商家发码与客户使用

1. 商家在闲鱼内处理订单后，登录商家端，设置发码数量、每码次数、有效天数和可选的订单备注。
2. 生成后复制或下载完整授权码，按平台允许的方式交付。授权码的有效期从发放时开始按 24 小时计算，填 0 为长期有效。商家登录后可在列表中查看完整授权码。
3. 买家在客户端输入授权码，同一个码在不同设备共用额度。每次成功生成或解码扣 1 次，失败不扣次。
4. 商家可以搜索授权码或备注、筛选状态、查看用量和上次使用时间。上次使用时间按北京时间显示，取最近一次成功扣次的时间。停用即刻生效，已交付码图的扫码行为取决于图中原有的目标。

付款和订单由卖家在交易平台处理。网站负责发码、记账和生成。

## 制码类型

| 类型 | 配置 | 交付结果 |
| --- | --- | --- |
| 网址二维码 | 默认可用。网址支持 HTTP/HTTPS，可选 Logo 和颜色 | 标准二维码 PNG。添加 Logo 后会回读校验网址 |
| 微信小程序码 | 设置 WECHAT_APP_ID 和 WECHAT_APP_SECRET，使用自己的小程序或已获授权的小程序凭证 | 微信官方接口生成的 PNG，目标是该小程序的已发布页面。此版本连接一个小程序 |
| 网址葵花码 | 设置 WXCODE_STUDIO_URL，指向独立部署的 wxcode-studio | URL + Logo 生成结果。部署下述扩展后输出 1200 × 1200 PNG，可在工作台放大预览 |
| 葵花码解码 | 部署下述扩展，再设 WXCODE_DECODE_ENABLED=1 | 上传最大 2 MB 的 PNG、JPEG 或 WebP。返回原始文本，二进制内容以 Base64 显示 |

微信与葵花码服务未配置时，页面会显示「未开通」。本仓库实现了上游 HTTP 适配器，未打包 wxcode-studio 的源码、模型或二进制。

从已安装的 wxcode-studio 镜像构建高清生成与解码扩展，例如：

    docker build -t blessing-wxcode:with-decode --build-arg WXCODE_BASE=blessing-wxcode:9e901f3 deploy/wxcode-extension

在私有生成服务上使用新镜像，继续使用现有回环端口和容器约束。部署前确认上游和原生组件的商用授权，并对生成的高清图片做手机微信实扫。未识别或不可读取的图片会返回提示。

## 部署

- 运行 npm run build，以 npm start 启动生产服务。默认监听 127.0.0.1:4173，可用 HOST 和 PORT 修改。
- 对外部署时，在 HTTPS 反向代理后运行并设置 APP_ORIGIN 为真实来源，例如 https://code.example.com。填写后 API 会按该来源校验浏览器写请求，并写入 Secure Cookie。
- 如由同机反向代理接收外部流量，需由代理覆盖 X-Forwarded-For，再设置 TRUST_LOOPBACK_PROXY=1，使登录和兑换限速按访客 IP 生效。
- 将 DB_PATH 指向持久化目录，备份 SQLite。备份运行中的实例时，使用 SQLite 一致性备份方式。数据库中保存明文授权码，完整码仅通过已登录的商家端接口返回。轮换商家口令后，旧商家会话失效。
- 成功请求的图片最多可重试取回 24 小时，并由后台定期清理缓存。额度和用量记录会保留。每次生成带请求编号，结果与扣次写入同一个数据库事务。

如使用 Nginx，把以下配置放在实际 HTTPS 站点的 server 块中：

    location / {
        client_max_body_size 3m;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_pass http://127.0.0.1:4173;
        proxy_read_timeout 90s;
    }
