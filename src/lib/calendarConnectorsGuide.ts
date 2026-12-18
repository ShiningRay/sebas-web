// 配置指引（设置页与空态共用）：片段是纯 YAML，不走 i18n
// 非组件模块：设置页与日历空态共用的配置指引常量（组件文件只导出组件，保 fast refresh）。
export const CALENDAR_CONNECTORS_GUIDE = {
  yaml: `calendar:
  sync:
    poll_interval_seconds: 900
  connectors:
    - account: work
      provider: caldav
      base_url: https://caldav.example.com
      calendar_home_path: /dav/
      username: me@example.com
      privacy: details
    - account: gmail
      provider: google
      auth:
        token_url: https://oauth2.googleapis.com/token`,
  vault: [
    'sebas mcp token set calendar/work/password < secret.txt',
    'sebas mcp token set calendar/gmail/client_id < id.txt',
    'sebas mcp token set calendar/gmail/client_secret < cs.txt',
    'sebas mcp token set calendar/gmail/refresh_token < rt.txt',
  ],
}

