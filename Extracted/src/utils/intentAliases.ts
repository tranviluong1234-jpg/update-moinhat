/** Vietnamese aliases shared by the offline Local Command Router. Keep phrase
 * variants here so adding a spoken synonym does not require changing handlers. */
export function normalizeVietnameseCommand(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/[-_]/g, ' ')
    .toLowerCase()
    .replace(/[“”"'`]/g, ' ')
    .replace(/[.,!?;()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const INTENT_ALIASES = {
  enable: ['bat', 'mo', 'kich hoat', 'cho phep'],
  disable: ['tat', 'ngat', 'vo hieu hoa', 'dung'],
  open: ['mo', 'vao', 'hien thi', 'truy cap'],
  status: ['kiem tra', 'xem trang thai', 'trang thai', 'dang bat khong', 'dang tat khong'],
  mute: ['tat chuong', 'im lang', 'mute', 'tat tieng'],
  unmute: ['bat chuong', 'bat tieng', 'bo im lang', 'unmute'],
  volumeUp: ['to len', 'tang am luong', 'lon hon'],
  volumeDown: ['nho lai', 'giam am luong', 'nho hon'],
  readNotifications: ['doc thong bao', 'doc lai thong bao', 'tom tat thong bao', 'doc tin moi'],
  stopReading: ['dung doc', 'ngung doc', 'thoi doc', 'im di'],
};


/** Device settings aliases. The router maps these stable keys to native Settings intents. */
export const SETTING_ALIASES = [
  { setting: 'wifi', words: ['wifi', 'wi fi', 'mang khong day'] },
  { setting: 'bluetooth', words: ['bluetooth', 'blue tooth'] },
  { setting: 'mobile_data', words: ['du lieu di dong', '4g', '5g', 'mang di dong'] },
  { setting: 'hotspot', words: ['diem phat song', 'hotspot', 'phat wifi'] },
  { setting: 'airplane', words: ['che do may bay', 'may bay', 'airplane'] },
  { setting: 'nfc', words: ['nfc'] },
  { setting: 'location', words: ['dinh vi', 'gps', 'vi tri'] },
  { setting: 'battery_saver', words: ['tiet kiem pin', 'pin sieu tiet kiem'] },
  { setting: 'dnd', words: ['khong lam phien', 'do not disturb', 'dnd'] },
  { setting: 'auto_rotate', words: ['tu dong xoay', 'xoay man hinh', 'tu xoay'] },
  { setting: 'always_on_display', words: ['man hinh luon bat', 'always on display', 'aod'] },
  { setting: 'night_mode', words: ['che do ban dem', 'che do toi', 'dark mode'] },
  { setting: 'auto_brightness', words: ['do sang tu dong', 'tu dong do sang'] },
  { setting: 'google_accounts', words: ['tai khoan google', 'tai khoan', 'google account'] },
  { setting: 'display', words: ['cai dat hien thi', 'cai dat man hinh', 'mo muc hien thi'] },
  { setting: 'sound', words: ['am thanh', 'cai dat am thanh'] },
  { setting: 'battery', words: ['cai dat pin', 'muc pin'] },
  { setting: 'apps', words: ['cai dat ung dung', 'quan ly ung dung', 'cai dat app'] },
  { setting: 'system_update', words: ['cap nhat he thong', 'cap nhat phan mem', 'system update'] },
  { setting: 'general', words: ['cai dat chung', 'cai dat dien thoai', 'cai dat he thong'] },
] as const;

/** Shared parser patterns live here so new spoken variants can be added centrally.
 * Patterns expect normalizeVietnameseCommand() output (lowercase, no accents). */
export const LOCAL_INTENT_REGEX = {
  stopNotificationReading: /(?:dung|ngung|thoi) doc(?: lai)? thong bao|^im di$/,
  readNotifications: /(?:doc|tom tat|xem lai).*(?:thong bao|tin nhan|\d+\s+tin|tin gan nhat)|(?:thong bao|tin nhan|tin gan nhat).*(?:doc|tom tat)/,
  createAlarm: /dat bao thuc|dat gio bao thuc/,
  createTimer: /hen gio/,
  ringerSilent: /tat chuong|im lang|mute|tat tieng/,
  ringerNormal: /bat chuong|bat tieng|bo im lang|unmute/,
  ringerVibrate: /bat rung|che do rung|chuyen sang rung/,
  diagnostics: /chan doan(?: mot cham| 1 cham)?|kiem tra loi ung dung/,
  flashlightOn: /^(?:bat|mo) den pin$|bat den flash/,
  flashlightOff: /^(?:tat|ngung) den pin$|tat den flash/,
  screenshot: /chup (?:anh )?man hinh|screenshot/,
  home: /^(?:ve|tro ve|quay ve) man hinh chinh$/,
  powerMenu: /^(?:mo menu nguon|mo menu power|khoi dong lai|restart dien thoai)$/ ,
  startStopwatch: /^(?:bam gio|(?:bat|mo|chay|bat dau) bam gio)$/,
} as const;
