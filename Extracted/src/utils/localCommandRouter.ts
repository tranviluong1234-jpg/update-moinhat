import { INTENT_ALIASES, LOCAL_INTENT_REGEX, SETTING_ALIASES, normalizeVietnameseCommand } from './intentAliases';
import type { TabId } from '../types/app';

export type DeviceSetting =
  | 'wifi' | 'bluetooth' | 'mobile_data' | 'hotspot' | 'airplane' | 'nfc'
  | 'location' | 'battery_saver' | 'dnd' | 'auto_rotate' | 'always_on_display'
  | 'night_mode' | 'auto_brightness' | 'general' | 'google_accounts' | 'display'
  | 'sound' | 'battery' | 'apps' | 'system_update';

export type VolumeStream = 'media' | 'ring' | 'notification' | 'alarm' | 'call';

export type LocalCommand =
  | { type: 'none' }
  | { type: 'open_setting'; setting: DeviceSetting; operation: 'open' | 'enable' | 'disable' | 'status' }
  | { type: 'system_volume'; stream: VolumeStream; operation: 'set' | 'up' | 'down' | 'max' | 'min'; value?: number }
  | { type: 'ringer'; mode: 'normal' | 'vibrate' | 'silent' }
  | { type: 'read_notifications'; app?: 'zalo' | 'bank' | 'acb' | 'sms' | 'facebook' | 'messenger'; sender?: string; limit: number; summary: boolean }
  | { type: 'stop_notification_reading' }
  | { type: 'alarm'; hour: number; minute: number; dayOffset: 0 | 1; weekday?: number; label: string }
  | { type: 'timer'; seconds: number; label: string }
  | { type: 'clock_open'; screen: 'alarms' | 'timers' | 'stopwatch' }
  | { type: 'clock_manage'; screen: 'alarms' | 'timers'; action: 'cancel' | 'snooze' }
  | { type: 'flashlight'; enabled: boolean }
  | { type: 'open_app'; appName: string }
  | { type: 'open_url'; url: string }
  | { type: 'navigate_tab'; tab: TabId; label: string }
  | { type: 'pocket_config'; enabled: boolean }
  | { type: 'shake_config'; enabled: boolean }
  | { type: 'diagnostics' }
  | { type: 'data_export'; format: 'json' | 'csv' }
  | { type: 'data_import'; format: 'json' | 'csv' }
  | { type: 'web_page_action'; action: 'summary' | 'translate' }
  | { type: 'media_seek'; deltaSeconds: number }
  | { type: 'media_control'; action: 'pause' | 'resume' | 'stop' | 'next' | 'prev' }
  | { type: 'inventory_search'; query: string }
  | { type: 'smart_home'; action: 'on' | 'off' | 'status'; device: string; room?: string }
  | { type: 'screenshot' }
  | { type: 'home' }
  | { type: 'power_menu' }
  | { type: 'unsupported_local'; reply: string };

function hasAny(text: string, words: readonly string[]): boolean {
  return words.some((word) => text.includes(word));
}

function parseWeekday(text: string): number | undefined {
  const map: Array<[RegExp, number]> = [
    [/chu nhat|chu nhat hang tuan/, 1],
    [/thu hai|thu 2/, 2], [/thu ba|thu 3/, 3], [/thu tu|thu 4/, 4],
    [/thu nam|thu 5/, 5], [/thu sau|thu 6/, 6], [/thu bay|thu 7/, 7],
  ];
  for (const [regex, day] of map) if (regex.test(text)) return day;
  return undefined;
}

function extractLabel(text: string, fallback: string): string {
  const match = text.match(/(?:ten|nhan|ghi chu|voi nhan)\s+(.+)$/);
  return (match?.[1] || fallback).trim().slice(0, 80);
}

function parseClockTime(text: string): { hour: number; minute: number } | null {
  // Prefer a number explicitly followed by gio/h/colon so "thứ 2 lúc 8 giờ"
  // does not accidentally interpret the weekday as the alarm hour.
  const explicit = text.match(/(?:luc\s*)?(\d{1,2})\s*(?:gio|h|:)\s*(\d{1,2})?/);
  const fallback = explicit || text.match(/(?:luc\s+)(\d{1,2})(?!\s*(?:thu|ngay))/);
  if (!fallback) return null;
  let hour = Number(fallback[1]);
  const minute = Number(fallback[2] || 0);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute > 59 || hour > 24) return null;
  const evening = /toi|chieu|pm/.test(text);
  const morning = /sang|am/.test(text);
  if (evening && hour < 12) hour += 12;
  if (morning && hour === 12) hour = 0;
  if (hour === 24 && minute !== 0) return null;
  if (hour === 24) hour = 0;
  return { hour, minute };
}

export function routeLocalCommand(rawText: string): LocalCommand {
  const text = normalizeVietnameseCommand(rawText);
  if (!text) return { type: 'none' };

  if (LOCAL_INTENT_REGEX.stopNotificationReading.test(text) || hasAny(text, INTENT_ALIASES.stopReading)) {
    return { type: 'stop_notification_reading' };
  }

  // Read/open Clock screens before parsing alarm creation, otherwise "xem báo thức"
  // would be interpreted as an incomplete request to create an alarm.
  if (/\b(xem|mo|liet ke|hien thi)\b/.test(text) && /bao thuc/.test(text)) return { type: 'clock_open', screen: 'alarms' };
  if (/\b(xem|mo|liet ke|hien thi)\b/.test(text) && /hen gio|bo dem/.test(text)) return { type: 'clock_open', screen: 'timers' };
  if (LOCAL_INTENT_REGEX.startStopwatch.test(text)) return { type: 'clock_open', screen: 'stopwatch' };

  if (/huy|xoa|tat|bo qua|bao lai/.test(text) && /bao thuc|hen gio|dong ho/.test(text)) {
    return { type: 'clock_manage', screen: /hen gio/.test(text) ? 'timers' : 'alarms', action: /bao lai/.test(text) ? 'snooze' : 'cancel' };
  }

  // Clock: alarm and countdown timer are always handled before any AI route.
  const volumeCommandInClockPhrase = /(?:am luong|volume)/.test(text) && /(?:dat|chinh|tang|giam|to len|nho lai)/.test(text);
  const hasAlarmTime = /bao thuc/.test(text) && Boolean(parseClockTime(text)) && !volumeCommandInClockPhrase;
  const alarmCreateRequested = /dat bao thuc|dat gio bao thuc/.test(text) || hasAlarmTime;
  const timerRequested = LOCAL_INTENT_REGEX.createTimer.test(text) && !/bao thuc/.test(text);
  if (alarmCreateRequested || timerRequested) {
    const isTimer = timerRequested;
    if (isTimer) {
      const duration = text.match(/(\d{1,5})\s*(giay|s|phut|p|gio|h)\b/);
      if (!duration) return { type: 'unsupported_local', reply: 'Anh cho em biết số phút hoặc giây cần hẹn giờ nhé.' };
      const amount = Number(duration[1]);
      const unit = duration[2];
      const seconds = amount * (unit === 'gio' || unit === 'h' ? 3600 : unit === 'phut' || unit === 'p' ? 60 : 1);
      if (seconds < 1 || seconds > 86400) return { type: 'unsupported_local', reply: 'Thời lượng hẹn giờ phải từ 1 giây đến 24 giờ.' };
      return { type: 'timer', seconds, label: extractLabel(text, 'Vĩ Lương Business') };
    }
    const time = parseClockTime(text);
    if (!time) return { type: 'unsupported_local', reply: 'Anh đọc giúp em giờ báo thức, ví dụ 6 giờ 30 hoặc 8 giờ sáng nhé.' };
    return {
      type: 'alarm', hour: time.hour, minute: time.minute,
      dayOffset: /ngay mai|sang mai/.test(text) ? 1 : 0,
      weekday: parseWeekday(text),
      label: extractLabel(text, /ngay mai|sang mai/.test(text) ? 'Ngày mai' : 'Vĩ Lương Business'),
    };
  }
  if (/\b(dung|tat|ket thuc) bam gio\b/.test(text)) return { type: 'unsupported_local', reply: 'Em chưa thể dừng bấm giờ của ứng dụng Đồng hồ khác; em mở Đồng hồ để anh thao tác nhé.' };

  // Notification reading, with optional source/sender filter.
  if (/bo qua thong bao trung|loc bo thong bao trung|khong doc thong bao trung/.test(text)) {
    return { type: 'unsupported_local', reply: 'Em đã có cơ chế loại thông báo trùng khi đọc lại. Anh ra lệnh đọc lại thông báo, các bản tin trùng sẽ được bỏ qua.' };
  }

  if (hasAny(text, INTENT_ALIASES.readNotifications) || LOCAL_INTENT_REGEX.readNotifications.test(text)) {
    const app = /zalo/.test(text) ? 'zalo'
      : /\bacb\b|ngan hang|bank/.test(text) ? (/\bacb\b/.test(text) ? 'acb' : 'bank')
      : /sms|tin nhan/.test(text) ? 'sms'
      : /facebook/.test(text) ? 'facebook'
      : /messenger/.test(text) ? 'messenger' : undefined;
    const senderMatch = text.match(/(?:tu|nguoi gui|cua)\s+(.+?)(?=\s+(?:qua|tren|bang)\s+(?:zalo|messenger|facebook|sms|acb|ngan hang)|\s+\d{1,2}\s+(?:tin|thong bao)|$)/);
    const candidateSender = senderMatch?.[1]?.trim();
    const candidateIsApp = candidateSender ? /^(zalo|acb|ngan hang|bank|sms|tin nhan|facebook|messenger)$/.test(candidateSender) : false;
    const limitMatch = text.match(/\b(\d{1,2})\s+(?:tin|thong bao)\b/);
    return {
      type: 'read_notifications', app,
      sender: candidateIsApp ? undefined : candidateSender,
      limit: Math.max(1, Math.min(50, Number(limitMatch?.[1] || 10))),
      summary: /tom tat/.test(text),
    };
  }

  if (/tra loi (?:thong bao|tin nhan)|phan hoi thong bao/.test(text)) {
    const recipient = text.match(/(?:cho|toi)\s+([^:]+?)(?:\s+(?:noi dung|la|rang)|:|$)/)?.[1]?.trim();
    const message = text.match(/(?:noi dung|la|rang|:)\s*(.+)$/)?.[1]?.trim();
    if (!recipient) return { type: 'unsupported_local', reply: 'Anh muốn trả lời cho ai? Em chưa gửi gì cả; anh nói rõ tên người nhận trước nhé.' };
    if (!message) return { type: 'unsupported_local', reply: `Anh muốn trả lời ${recipient} nội dung gì? Em chưa gửi tin nhắn.` };
    return { type: 'unsupported_local', reply: `Đã nhận người nhận ${recipient} và nội dung trả lời. Phiên bản NotificationReader hiện chưa lưu RemoteInput/PendingIntent của từng thông báo nên em chưa thể gửi trả lời trực tiếp an toàn; em không tự ý gửi nhầm qua SMS hoặc app khác.` };
  }

  // Ringer modes; assistant TTS is intentionally not coupled to Media volume.
  if (LOCAL_INTENT_REGEX.ringerSilent.test(text)) return { type: 'ringer', mode: 'silent' };
  if (LOCAL_INTENT_REGEX.ringerNormal.test(text)) return { type: 'ringer', mode: 'normal' };
  if (LOCAL_INTENT_REGEX.ringerVibrate.test(text)) return { type: 'ringer', mode: 'vibrate' };

  // Media commands are local and only act on an existing in-app playback session.
  if (/^(?:phat|tiep tuc|tiep tuc phat|phat tiep|nghe tiep)$/.test(text)) {
    return { type: 'media_control', action: 'resume' };
  }
  if (/^(?:tam dung|tam dung nhac|tam dung phim|dung lai)$/.test(text)) {
    return { type: 'media_control', action: 'pause' };
  }
  if (/^(?:dung|dung phat|dung trinh phat|tat trinh phat|dong trinh phat|tat phim|dung nhac)$/.test(text)) {
    return { type: 'media_control', action: 'stop' };
  }
  if (/^(?:bai tiep|bai tiep theo|bai ke tiep|chuyen bai|qua bai|next)$/.test(text)) {
    return { type: 'media_control', action: 'next' };
  }
  if (/^(?:bai truoc|quay lai bai|previous)$/.test(text)) {
    return { type: 'media_control', action: 'prev' };
  }

  // Additional media commands are local; seeking is only executed by the active in-app player.
  const seekMatch = text.match(/(?:tua|nhay)\s+(toi|lui|them|ve sau|ve truoc)?\s*(\d{1,4})\s*(giay|s|phut|p)?/);
  if (seekMatch) {
    const amount = Number(seekMatch[2] || 10) * (seekMatch[3] === 'phut' || seekMatch[3] === 'p' ? 60 : 1);
    const backwards = /lui|ve truoc/.test(seekMatch[1] || '');
    return { type: 'media_seek', deltaSeconds: backwards ? -amount : amount };
  }
  if (/thich bai nay|like bai nay|khong thich bai nay|bo thich bai nay|dislike bai nay/.test(text)) {
    return { type: 'unsupported_local', reply: 'Trình phát hiện tại chưa cung cấp điều khiển Thích/Không thích thống nhất cho mọi nguồn phát. Em không tự ý gửi thao tác sang dịch vụ khác.' };
  }

  // System volume streams. Plain "tăng âm lượng" remains the existing player-volume command.
  const stream: VolumeStream | undefined = /chuong/.test(text) ? 'ring'
    : /thong bao/.test(text) ? 'notification'
    : /bao thuc/.test(text) ? 'alarm'
    : /cuoc goi|thoai/.test(text) ? 'call'
    : /am luong he thong|media he thong|am luong dien thoai|am luong media|am luong chung|media/.test(text) ? 'media'
    : undefined;
  if (stream) {
    const setMatch = text.match(/(?:dat|chinh|de)\s+.*?(\d{1,3})\s*(%|phan tram|tren 10|tren muoi)?/);
    if (setMatch) {
      let value = Number(setMatch[1]);
      if (setMatch[2] === 'tren 10' || setMatch[2] === 'tren muoi' || /\/10\b|tren 10|tren muoi/.test(text)) value *= 10;
      return { type: 'system_volume', stream, operation: 'set', value: Math.max(0, Math.min(100, value)) };
    }
    if (/toi da|max volume|lon nhat/.test(text)) return { type: 'system_volume', stream, operation: 'max' };
    if (/toi thieu|nho nhat|min volume/.test(text)) return { type: 'system_volume', stream, operation: 'min' };
    if (/tang|to len|lon hon/.test(text)) return { type: 'system_volume', stream, operation: 'up' };
    if (/giam|nho lai|nho hon/.test(text)) return { type: 'system_volume', stream, operation: 'down' };
  }

  // Pocket / shake toggles must stay synchronized with the Settings tab.
  if (/cam bien bo tui|che do bo tui/.test(text)) {
    if (/tat|ngat/.test(text)) return { type: 'pocket_config', enabled: false };
    if (/bat|mo|kich hoat/.test(text)) return { type: 'pocket_config', enabled: true };
  }
  if (/lac 2 cai|lac hai cai|lac may/.test(text)) {
    if (/tat|ngat/.test(text)) return { type: 'shake_config', enabled: false };
    if (/bat|mo|kich hoat/.test(text)) return { type: 'shake_config', enabled: true };
  }

  if (LOCAL_INTENT_REGEX.diagnostics.test(text)) return { type: 'diagnostics' };

  // Common local device actions.
  if (LOCAL_INTENT_REGEX.flashlightOn.test(text)) return { type: 'flashlight', enabled: true };
  if (LOCAL_INTENT_REGEX.flashlightOff.test(text)) return { type: 'flashlight', enabled: false };
  const explicitAppMatch = rawText.match(/^(?:mở|mo|bật|bat)\s+(?:ứng dụng|ung dung|app)\s+(.+)$/i);
  if (explicitAppMatch?.[1]?.trim()) return { type: 'open_app', appName: explicitAppMatch[1].trim() };
  const urlMatch = rawText.match(/(?:mở|mo|truy cập|truy cap)(?:\s+(?:url|đường dẫn|duong dan|trang web))?\s+(https?:\/\/\S+|www\.\S+)/i);
  if (urlMatch) return { type: 'open_url', url: urlMatch[1].startsWith('http') ? urlMatch[1] : `https://${urlMatch[1]}` };
  if (LOCAL_INTENT_REGEX.home.test(text)) return { type: 'home' };
  if (LOCAL_INTENT_REGEX.powerMenu.test(text)) return { type: 'power_menu' };
  if (LOCAL_INTENT_REGEX.screenshot.test(text)) return { type: 'screenshot' };

  // Explicitly route common phone settings locally. Android 10+ may require user confirmation.
  for (const item of SETTING_ALIASES) {
    if (!hasAny(text, item.words)) continue;
    const isStatus = /kiem tra|trang thai|dang bat khong|dang tat khong/.test(text);
    const isEnable = /\b(bat|kich hoat|cho phep)\b/.test(text) || (/\bmo\b/.test(text) && !/cai dat|trang|muc/.test(text));
    const isDisable = /\b(tat|ngat|vo hieu hoa)\b/.test(text);
    const isOpen = /cai dat|mo trang|vao phan|hien thi/.test(text) || (!isEnable && !isDisable && !isStatus);
    return { type: 'open_setting', setting: item.setting, operation: isStatus ? 'status' : isEnable ? 'enable' : isDisable ? 'disable' : 'open' };
  }

  // Smart-home intent is local and must not fall through to a missing API key.
  const smartHome = text.match(/\b(bat|mo|tat|ngat|kiem tra|trang thai)\s+(.+?)(?:\s+o\s+(phong .+))?$/);
  if (smartHome && /may giat|den|quat|may lanh|camera|o cam|tivi/.test(smartHome[2])) {
    const action = /tat|ngat/.test(smartHome[1]) ? 'off' : /kiem tra|trang thai/.test(smartHome[1]) ? 'status' : 'on';
    const device = smartHome[2].replace(/^trang thai\s+/, '').trim();
    return { type: 'smart_home', action, device, room: smartHome[3]?.trim() };
  }

  const machineSearch = text.match(/(?:tim|mo|xem)\s+(?:may|may moc|may chach|may chat|may ep|may dap|may may)\s*(.*)$/);
  if (machineSearch && /may/.test(text)) {
    const query = machineSearch[0].replace(/^(tim|mo|xem)\s+/, '').trim();
    return { type: 'inventory_search', query };
  }

  // Local data export is supported by the existing backup service. Import is
  // routed to Settings because applying a backup requires the user's file selection.
  const exportMatch = text.match(/(?:xuat|sao luu).*(json|csv)/);
  if (exportMatch) return { type: 'data_export', format: exportMatch[1] as 'json' | 'csv' };
  const importMatch = text.match(/(?:nhap|khoi phuc).*(json|csv)/);
  if (importMatch) return { type: 'data_import', format: importMatch[1] as 'json' | 'csv' };

  // Web page summary/translation is recognized locally; the current WebView does
  // not expose a local page-text extraction/translation model to this router.
  if (/^(?:tom tat|summary).*(?:trang|noi dung)|(?:trang|noi dung).*(?:tom tat|summary)/.test(text)) {
    return { type: 'web_page_action', action: 'summary' };
  }
  if (/^(?:dich|translate).*(?:trang|noi dung)|(?:trang|noi dung).*(?:dich|translate)/.test(text)) {
    return { type: 'web_page_action', action: 'translate' };
  }

  // Existing app-local tabs, inventory, web and business flows.
  if (/^(mo|vao|chuyen sang|xem) tab\s+/.test(text)) {
    if (/kho|hang ton|may moc/.test(text)) return { type: 'navigate_tab', tab: 'inventory', label: 'Kho hàng' };
    if (/don hang/.test(text)) return { type: 'navigate_tab', tab: 'orders', label: 'Đơn hàng' };
    if (/khach hang/.test(text)) return { type: 'navigate_tab', tab: 'customers', label: 'Khách hàng' };
    if (/web|trinh duyet/.test(text)) return { type: 'navigate_tab', tab: 'web', label: 'Web' };
    if (/thong bao/.test(text)) return { type: 'navigate_tab', tab: 'notifications', label: 'Thông báo' };
    if (/cai dat/.test(text)) return { type: 'navigate_tab', tab: 'settings', label: 'Cài đặt' };
  }
  if (/mo web|mo tab web|mo trinh duyet trong app/.test(text)) return { type: 'navigate_tab', tab: 'web', label: 'Web' };
  if (/sao luu du lieu/.test(text)) return { type: 'navigate_tab', tab: 'settings', label: 'Cài đặt sao lưu dữ liệu' };

  return { type: 'none' };
}
