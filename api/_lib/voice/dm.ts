// Bộ não hội thoại: nhận câu nói (đã chuyển thành chữ) + trạng thái hiện tại → quyết định bước kế tiếp.
// Nguyên tắc: LLM chỉ "hiểu" (intent + slot thô). Việc đủ/thiếu slot, hỏi lại, xác nhận, phân giải người nhận
// đều do code ở đây quyết định để chắc chắn và kiểm thử được. Xem docs/VOICE_AGENT.md mục 4.

import { guardBpSay } from './bp_guard.js';
import { ordinalFromText, resolveUiCommand, type UiContext, type UiControl } from './ui_cmd.js';
import { dailyReply, UNSUPPORTED_CHIPS } from './daily.js';
import { bpHistoryQuery, screenIntent, skipDoseQuery } from './nav.js';
import { dialect } from './dialect.js';
import { familyQuery } from './family.js';
import { isReferentialQuery, readListIntent, scrollIntent, habitTopicFor, personalChips, videoFeedback, videoIntent, videoRecall } from './video_nlu.js';

export type Expect = 'command' | 'free_text' | 'yes_no' | 'choice' | 'name' | 'none';
export type Contact = { id: string; kind: 'direct' | 'group'; name: string; username?: string; aliases?: string[] };
export type Ui = { screen?: string; roomId?: string | null; contacts?: Contact[]; honorific?: string; context?: UiContext };
export type Task = { intent: string; slots: Record<string, string> };
export type DState = {
  task?: Task | null;
  pending?: string | null;
  expects?: Expect;
  choices?: { id: string; name: string }[];
  aliasPhrase?: string | null; // cụm quan hệ đang hỏi ("con trai") để học bí danh
};
export type SayClass = 'static' | 'emergency' | 'important' | 'other';
export type Action = 'ask' | 'confirm' | 'execute' | 'answer' | 'cancel' | 'unsupported' | 'repeat';
export type Decision = {
  action: Action;
  intent: string | null;
  task: Task | null;
  pending: string | null;
  expects: Expect;
  choices: { id: string; name: string }[];
  say: string;
  sayClass: SayClass;
  expectsReply: boolean;
  chips: string[];
  aliasPhrase: string | null;
  learnAlias?: { alias: string; contactId: string };
  /** Người dùng chào tạm biệt: app nói xong câu chào thì tự đóng Vy. */
  endSession?: boolean;
};

export type NluResult = {
  intent: string;
  recipient: string;
  content: string;
  feature: string;
  say: string;
  /** Động từ người dùng nói khi nhắn tin ("hoi" = hỏi, "bao" = bảo/báo, "noi" = nói với): để chuẩn hoá tin cho đúng. */
  verb?: string;
  /** Chỉ với play_video khi chưa biết xem gì: gợi ý chạm được (tối đa 3) để Vy hỏi một câu. */
  chips?: string[];
  /** Lời do luật (đã duyệt) tạo ra: không qua bộ lọc lời khuyên huyết áp của mô hình, và có lớp lời nói riêng. */
  rule?: boolean;
  sayClass?: SayClass;
};
/** Chuẩn hoá nội dung tin nhắn trước khi gửi: sửa chuẩn câu, KHÔNG viết lại. Lỗi hay quá hạn thì trả về chính nội dung đã gọt gọn. */
export type Refine = (m: { content: string; recipient: string; verb?: string }) => Promise<string>;
export type Nlu = (text: string, ctx: { state: DState; ui: Ui; honorific: string }) => Promise<NluResult>;

// ---------- chuẩn hoá chữ ----------

/** Viết thường, bỏ dấu, bỏ ký tự lạ, gộp khoảng trắng — dùng để so khớp không phân biệt dấu. */
export function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const FILLERS = /^(a|a a|u|um|uhm|o|e|ờ|à|ừm|ờm)\s+/i;

export function cleanContent(s: string): string {
  let t = s.trim().replace(/\s+/g, ' ');
  while (FILLERS.test(t)) t = t.replace(FILLERS, '');
  if (!t) return '';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function lev(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// ---------- câu nói của Vy ----------

const HONORIFICS = ['bác', 'cô', 'chú', 'ông', 'bà', 'anh', 'chị'];
export function honorificOf(h?: string): string {
  return h && HONORIFICS.includes(h) ? h : 'bác';
}

const S = {
  askRecipient: (h: string) => `Dạ, ${h} muốn nhắn cho ai ạ?`,
  askContent: (h: string) => `Dạ, ${h} muốn nhắn gì ạ?`,
  askName: (h: string) => `Dạ, ${h} nói tên người đó trong danh bạ giúp con nhé.`,
  sentOk: () => 'Dạ, con gửi rồi ạ.',
  cancelled: () => 'Dạ, con hủy rồi ạ.',
  bye: (h: string) => `Dạ, con chào ${h} ạ.`,
  notHeard: (h: string) => `Con chưa nghe rõ, ${h} nói lại giúp con nhé.`,
  opened: () => 'Dạ, con mở rồi ạ.',
  help: (h: string) => `Con giúp ${h} nhắn tin, gọi điện, đo và xem huyết áp, nhắc uống thuốc, mở nhạc, tin tức, cải lương, và nói giờ giấc ạ.`,
  unsupported: (h: string) => `Dạ, việc này con chưa làm được ạ. ${cap(h)} thử nói: đo huyết áp, mở nhạc xưa, đọc tin nhắn, hoặc hỏi mấy giờ rồi nhé.`,
  emergency: (h: string) => `${cap(h)} hãy gọi 115 hoặc nhờ người thân ngay nhé. Nếu thấy nguy hiểm, đừng chờ ạ.`,
  trouble: (h: string) => `Con đang trục trặc một chút, ${h} thử lại sau nhé.`,
  confirmHint: (h: string) => `${h} nói "gửi" hoặc "sửa" giúp con nhé.`,
  askFeatureMissing: (h: string) => `Dạ, ${h} muốn mở phần nào ạ?`,
  askVideo: (h: string) => `Dạ, ${h} muốn xem hoặc nghe gì ạ?`,
};

/** Toàn bộ câu cố định (theo từng cách xưng hô) — dùng để chứng thực "câu tĩnh" ở /voice/tts và tạo cache dùng chung. */
export function staticTexts(): Set<string> {
  const out = new Set<string>();
  for (const h of HONORIFICS) {
    for (const f of [S.askRecipient, S.askContent, S.askName, S.notHeard, S.help, S.unsupported, S.trouble, S.confirmHint, S.askFeatureMissing, S.askVideo]) {
      out.add(f(h));
    }
  }
  out.add(S.sentOk());
  out.add(S.cancelled());
  out.add(S.opened());
  return out;
}

export function emergencyTexts(): Set<string> {
  return new Set(HONORIFICS.map((h) => S.emergency(h)));
}

// ---------- luật cứng (chạy trước LLM) ----------

const EMERGENCY = /\b(dau nguc|kho tho|bat tinh|ngat xiu|te liet|cap cuu|chay mau|nga roi|tim dap nhanh|bi nga|toi bi te|cuu toi|cuu voi|cuu giup|sap ngat|muon ngat|toi sam mat|tim dap manh|tim dap rat nhanh|khong tho duoc|tho khong noi|nghet tho|ngop tho|dau tim|nhoi tim|bi dot quy|dau hieu dot quy|mat meo|meo mieng|tay yeu|chan yeu|liet nua nguoi|noi khong ro|noi ngong|non ra mau|ho ra mau|di ngoai ra mau|muon chet|khong muon song|co nguoi nga|nguoi nga|bi ngat|toi te|bi te|mat toi meo|mieng toi meo|tay toi yeu|chan toi yeu|nhoi mau co tim)\b/;
/** Dấu hiệu mơ hồ: hỏi lại MỘT câu có hai nút trước khi báo động (quyết định Q2). */
const EMERGENCY_SOFT = /\b(met lam|choang vang|choang|xay xam|kho chiu lam|dau du doi|chong mat du doi|run ray|mat luc)\b/;
const CANCEL = /^(thoi|huy|dung|dung lai|bo di|thoi khong|khong gui nua|khong can nua)( a| nhe| di| roi)?$/;
const YES = /^(co|co a|vang|da|u|uh|um|dung|dung roi|luu|luu di|ghi|ghi di|gui|gui di|gui nhe|gui di nhe|gui luon|ok|okay|duoc|dong y|chuan|chinh xac|ung)( a| nhe| di| roi| nha)?$/;
const NO = /^(khong|khong phai|sai|sai roi|chua|khong dung|khong gui)( a| roi)?$/;
const EDIT_PREFIX = /^((khong phai|khong|sai roi|nham roi)\s*)?((sua lai|sua|nhan lai|doi thanh)(\s+(la|thanh))?\s*)?(?=\S|$)/;
const REPEAT = /(doc lai|nhac lai|nghe lai|noi lai|lap lai)/;

function matchPrefixWords(t: string, re: RegExp): number {
  const m = t.match(re);
  const s = m ? m[0].trim() : '';
  return s ? s.split(' ').length : 0;
}

/** Người dùng NÓI RÕ muốn báo SOS ("gọi SOS", "báo SOS", "kích hoạt SOS"); t đã bỏ dấu.
 *  Chỉ nói "SOS" trơn hoặc "bấm SOS" thì KHÔNG tính (có thể là nhắc tới nút): khi đó con trỏ chỉ vào nút. */
export function sosExplicit(t: string): boolean {
  return /^(goi|bao|kich hoat|phat|goi bao|bam goi) (nut )?sos( di| nhe| ngay| giup toi| giup con)*$/.test(t);
}

const FEATURE_WORDS: Record<string, string> = {
  chat: 'chat', 'tin nhan': 'chat', 'tro chuyen': 'chat',
  ocr: 'ocr', 'so lieu': 'ocr', 'doc so lieu': 'ocr',
  'huyet ap': 'bp', home: 'home', 'trang chu': 'home',
  'giai tri': 'fun', youtube: 'fun', fun: 'fun',
};
export function featureOf(s: string): string {
  const n = norm(s);
  if (FEATURE_WORDS[n]) return FEATURE_WORDS[n];
  for (const [k, v] of Object.entries(FEATURE_WORDS)) if (n.includes(k)) return v;
  return '';
}

const NOT_VIDEO = /\b(tin nhan|nhan tin|huyet ap|chat|ocr|trang chu|so lieu|nhan cho|gui cho)\b/;

/** Lấy lại cụm có dấu từ câu gốc để tìm trên YouTube chính xác hơn: tìm đoạn từ liền nhau trong câu gốc có cùng chữ không dấu với [content]. */
export function restoreAccents(orig: string, content: string): string {
  const want = norm(content);
  const n = content.trim().split(/\s+/).length;
  const words = orig.trim().split(/\s+/);
  for (let i = words.length - n; i >= 0; i--) {
    const win = words.slice(i, i + n).join(' ');
    if (norm(win) === want) return win.replace(/[.,!?;:]+$/g, '');
  }
  return content;
}

const QUERY_TAIL_FILLER = /(?:^|\s+)(len|di|nhe|nha|a|ne|nao|voi|luon|ngay|cho (?:toi|bac|con|co|chu)|giup (?:toi|con)|duoc khong)$/;
const QUERY_HEAD_FILLER = /^(cua|do|nay|kia|nhung|may|mot)\s+/;
/** Cụm chỉ "cái đã nghe/cái ở trên" chứ không phải từ khoá tìm được; chưa có lịch sử nên hỏi lại thay vì tìm chữ đó trên YouTube. */
const REFERENTIAL_QUERY = /^(do|nay|kia|dau|dau tien|lai|lai tu dau|tu dau|truoc|khac|nua|vua roi|luc nay|hom qua|hom truoc|toi hay nghe|hay nghe|nhu hom qua|nhu luc nay|nhu cu|nhu moi khi)$|\b(hom qua|hom truoc|luc nay|vua nghe|vua roi|hay nghe)\b/;
const BARE_MEDIA = /^(nhac|video|clip|phim|bai hat|ca khuc|bai|youtube|tivi|ti vi|truyen hinh)$/;

/** "mở bài Nối vòng tay lớn", "cho nghe nhạc xưa", "phát video con mèo": lấy phần từ khoá tìm video; null nếu không phải.
 *  Chuỗi rỗng nghĩa là người dùng muốn xem/nghe nhưng chưa nói gì cụ thể ("bật nhạc lên", "mở bài đó"): hỏi lại, đừng tìm. */
export function videoQuery(t: string): string | null {
  if (NOT_VIDEO.test(t)) return null;
  const m = t.match(/^(mo|phat|bat|cho (?:toi |con |bac )?(?:nghe|xem)|nghe|xem)\s+(?:(bai hat|ca khuc|bai|video|clip|nhac|phim|youtube)\s+)?(.{2,80})$/);
  if (!m) return null;
  const verb = m[1];
  const media = m[2];
  // "mở X" / "xem X" trần trụi dễ nhầm với lệnh khác: cần thêm từ chỉ video/nhạc.
  if (!media && (verb === 'mo' || verb === 'xem')) {
    // Trừ khi chính X là từ chỉ video/nhạc ("mở nhạc", "xem phim"): người dùng muốn nghe nhưng chưa nói gì.
    return BARE_MEDIA.test(strip(m[3])) ? '' : null;
  }
  const body = strip(m[3].replace(/\s+(tren )?(youtube|you tube)$/, ''));
  if (!body || BARE_MEDIA.test(body)) return '';
  const full = media === 'nhac' ? `nhac ${body}` : body;
  if (REFERENTIAL_QUERY.test(full) || REFERENTIAL_QUERY.test(body)) return '';
  return full.length >= 2 ? full : null;
}

/** Gọt đệm đầu/đuôi ("của", "lên", "đi nhé") để từ khoá tìm kiếm sạch. */
function strip(s: string): string {
  let r = s.trim();
  for (let i = 0; i < 4; i++) {
    const next = r.replace(QUERY_TAIL_FILLER, '').replace(QUERY_HEAD_FILLER, '').trim();
    if (next === r) break;
    r = next;
  }
  return r;
}

/** Lệnh điều khiển video đang phát: "dừng", "bài khác", "nhỏ đi"... (t đã bỏ dấu); trả về tên hành động hoặc null. */
export function videoControl(t: string): string | null {
  const tail = '( a| nhe| di| chut| giup con| giup toi| nua| thoi| len)*';
  const rules: [RegExp, string][] = [
    [new RegExp(`^(tam dung|dung lai|dung|ngung|tat nhac)${tail}$`), 'pause'],
    // "tắt video / đóng video / thoát video": rời màn phát (khác với tạm dừng).
    [new RegExp(`^(tat video|dong video|thoat video|thoat ra khoi video|dong bai nay|tat bai nay)${tail}$`), 'close'],
    // Phải đứng trước "phát lại" (tiếp tục): "phát lại từ đầu" là về giây 0, không phải bấm phát.
    [new RegExp(`^(phat lai tu dau|nghe lai tu dau|mo lai tu dau|tu dau|ve dau bai|nghe lai bai nay|phat lai bai nay|mo lai bai nay|nghe lai)${tail}$`), 'restart'],
    [new RegExp(`^(tiep tuc|phat tiep|phat lai|bat lai|nghe tiep|xem tiep|mo tiep|cho nghe tiep)${tail}$`), 'play'],
    [new RegExp(`^(bai khac|bai tiep theo|bai tiep|bai ke tiep|video khac|video tiep theo|chuyen bai|qua bai|bai sau)${tail}$`), 'next'],
    [new RegExp(`^(bai truoc|bai vua roi|video truoc)${tail}$`), 'previous'],
    [new RegExp(`^(to len|to hon|to tieng|lon len|lon hon|lon tieng|to nua|lon nua|tang len|tang am luong|tang tieng|nghe khong ro)${tail}$`), 'louder'],
    [new RegExp(`^(nho di|nho lai|nho hon|nho tieng|nho bot|nho xuong|nho nho|nho chut|bot tieng|bot am|giam am luong|giam tieng)${tail}$`), 'quieter'],
    // "bài này của ai", "bài gì đây": Vy đọc tên bài đang phát.
    [new RegExp(`^(bai nay (cua ai|ten (gi|la gi))|bai gi( day| the| vay)?|ai hat( bai nay)?( vay| the)?|ten bai( gi| la gi)?|day la bai gi)${tail}$`), 'info'],
  ];
  for (const [re, action] of rules) if (re.test(t)) return action;
  // "tua lại 30 giây", "lùi một chút", "tua tới 1 phút": tua theo giây (mặc định 15 giây, giống nút trên màn).
  const seek = t.match(/^(tua lai|lui lai|lui|tua nguoc|tua toi|tua len|tua nhanh|tua)(?: (\d{1,3}) (giay|phut))?(?: mot chut| chut)?( a| nhe| di| giup con| giup toi| thoi)*$/);
  if (seek) {
    const back = /^(tua lai|lui lai|lui|tua nguoc)$/.test(seek[1]);
    const n = seek[2] ? Number(seek[2]) * (seek[3] === 'phut' ? 60 : 1) : 15;
    const secs = Math.min(Math.max(n, 5), 600);
    return `${back ? 'back' : 'fwd'}:${secs}`;
  }
  // "hẹn giờ tắt nhạc sau 30 phút": tắt dần rồi dừng. Không nói số thì lấy 30 phút (mặc định đã duyệt).
  const sleep = t.match(/^hen gio (?:tat|dung)(?: nhac| video| bai)?(?: sau)?(?: (\d{1,3}) (phut|tieng|gio))?( a| nhe| di| giup con| giup toi)*$/);
  if (sleep) {
    const n = sleep[1] ? Number(sleep[1]) * (sleep[2] === 'phut' ? 1 : 60) : 30;
    return `sleep:${Math.min(Math.max(n, 1), 480)}`;
  }
  return null;
}

/** Số đo huyết áp đọc từ lời nói (t đã bỏ dấu): "huyết áp 130 trên 80 mạch 72", "cao 130 thấp 80", "130 trên 80".
 *  `ok:false` khi có số nhưng vô lý (để hỏi lại, không ghi bậy). null khi không phải câu nhập số đo. */
export type BpParse = { ok: true; sys: number; dia: number; pulse?: number } | { ok: false };
export function parseBp(t: string): BpParse | null {
  const hasContext = /\b(huyet ap|vua do|do duoc|ghi|luu|nhap|tam thu|tam truong|so do)\b/.test(t) || /\b\d{2,3} tren \d{2,3}\b/.test(t);
  if (!hasContext) return null;
  let rest = t;
  let pulse: number | undefined;
  const pm = rest.match(/\b(?:mach|nhip tim|nhip)\s*(?:la\s*)?(\d{2,3})\b/);
  if (pm) {
    pulse = Number(pm[1]);
    rest = rest.replace(pm[0], ' ');
  }
  let sys: number | undefined;
  let dia: number | undefined;
  const words = rest.match(/\b(?:cao|tam thu)\D{0,12}?(\d{2,3})\D{1,20}?(?:thap|tam truong)\D{0,12}?(\d{2,3})\b/);
  if (words) {
    sys = Number(words[1]);
    dia = Number(words[2]);
  } else {
    const m = rest.match(/\b(\d{2,3})\s*(?:tren|va|voi)?\s+(\d{2,3})\b/) ?? rest.match(/\b(\d{2,3})\s*tren\s*(\d{2,3})\b/);
    if (m) {
      sys = Number(m[1]);
      dia = Number(m[2]);
    }
  }
  if (sys === undefined || dia === undefined) return null;
  if (sys < 70 || sys > 260 || dia < 40 || dia > 160 || sys <= dia) return { ok: false };
  if (pulse !== undefined && (pulse < 30 || pulse > 220)) pulse = undefined;
  return { ok: true, sys, dia, pulse };
}

/** Người nhận cuộc gọi ("gọi cho con trai", "gọi điện cho cô Lan", "gọi 115"); chỉ nhận khi có "điện/cho/đến/tới" hoặc số.
 *  Trả về cụm tên (có thể rỗng nếu chỉ nói "gọi điện"), hoặc null nếu không phải lệnh gọi. t đã bỏ dấu. */
export function callTarget(t: string): string | null {
  // "gọi cấp cứu", "gọi xe cấp cứu": người dùng chủ động gọi nên quay 115 (có đếm ngược và nút Huỷ), không đọc một đoạn khuyên.
  if (/^(?:bam )?(?:goi|bam|quay) (?:dien )?(?:thoai )?(?:cho |den |toi )?(?:xe |so )?cap cuu(?: di| nhe| ngay| giup toi| giup con| gium| dum)*$/.test(t)) return '115';
  if (/\bvideo\b/.test(t)) return null;
  let m = t.match(/^goi (?:dien )?(?:thoai )?(?:cho|den|toi) (.+)$/);
  if (!m) m = t.match(/^goi dien(?: thoai)?(?: cho)?\s*(.*)$/);
  if (!m) m = t.match(/^(?:goi|bam may goi) (115|113|114)$/);
  if (!m) return null;
  return m[1].replace(/\s+(di|nhe|nha|a|giup toi|giup con|cho toi|cho con|ngay|luon)$/g, '').trim();
}

/** Câu hỏi "có quên/bỏ sót cữ thuốc nào không", "đã uống thuốc chưa"; t đã bỏ dấu. Vy đọc ra các cữ quá giờ chưa uống. */
export function forgotQuery(t: string): boolean {
  const tail = '( a| nhi| nhe| vay| the| day)*';
  if (/\b(quen|bo sot|bo lo|bo qua)\b.*\b(cu|lan|dot|thuoc|uong)\b.*\b(nao|khong|chua)\b/.test(t) && !/\broi\b/.test(t)) return true;
  if (/\b(cu|lan|dot|thuoc)\b.*\b(nao|gi)\b.*\b(quen|chua uong|bo sot)\b/.test(t) && /\b(khong|chua)\b/.test(t)) return true;
  if (new RegExp('^(hom nay )?(toi |con |em )?(da )?uong thuoc( hom nay)? chua' + tail + '$').test(t)) return true;
  if (/\bchua uong\b.*\b(nao|khong)\b/.test(t)) return true;
  return false;
}

/** Người dùng BÁO đã uống ("uống rồi", "tôi uống thuốc rồi", "uống xong rồi"); t đã bỏ dấu. Câu hỏi hay câu phủ định không tính. */
export function markDoseQuery(t: string): boolean {
  if (/\b(chua|khong|dung|co|may|nao|gi|sao|chua)\b/.test(t) && !/\bco uong\b/.test(t)) return false;
  return /^(vua |da )*(toi |con |em )?(vua |da )*uong (het |xong )?(thuoc )?(ca )?(roi|xong|xong roi|het roi)( a| nhe| nha| day| ne| nghen)*$/.test(t);
}

/** Người dùng nói lát nữa mới uống ("lát nữa tôi uống", "chưa uống, nhắc lại sau"); t đã bỏ dấu. */
export function snoozeDoseQuery(t: string): boolean {
  return /^(chua uong( thuoc)?|lat nua (toi |con )?uong( thuoc)?|chut nua (toi |con )?uong( thuoc)?|nhac (toi |con )?lai (sau|lat nua)|nhac lai sau)( a| nhe| nha| nghen| day)*$/.test(t);
}

/** Câu HỎI về lịch uống thuốc ("tối nay tôi phải uống thuốc gì", "mấy giờ uống thuốc", "cữ thuốc kế tiếp"); t đã bỏ dấu.
 *  Chỉ nhận câu hỏi, KHÔNG nhận câu khẳng định như "tôi uống thuốc rồi" (đó là báo đã uống) hay "mở thuốc" (mở màn). */
export function medsQuery(t: string): boolean {
  if (/^(cu|lan|dot) (ke tiep|tiep theo)$/.test(t)) return true; // "cữ kế tiếp" (cữ chỉ nói về thuốc)
  if (forgotQuery(t)) return true; // "hôm nay tôi có quên cữ nào không"
  if (!/\bthuoc\b/.test(t)) return false;
  if (/\b(roi|chua uong|het thuoc|mua thuoc|doi thuoc|bo thuoc|dung thuoc|doc don|don thuoc|tac dung|phu|liet)\b/.test(t)) return false;
  if (/^(mo|vao|xem|chuyen (sang|qua|den)|chup|quet|them|sua) /.test(t)) return false;
  if (/\b(uong thuoc|thuoc)\b.*\b(gi|nao|may gio|bao gio|khi nao|luc nao|chua|the nao)\b/.test(t)) return true;
  if (/\b(may gio|bao gio|khi nao|luc nao|gio nao)\b.*\b(uong thuoc|thuoc)\b/.test(t)) return true;
  if (/\b(uong|phai uong)\b.*\bthuoc\b.*\b(hom nay|toi nay|sang nay|trua nay|chieu nay)\b/.test(t)) return true;
  if (/\b(hom nay|toi nay|sang nay|trua nay|chieu nay)\b.*\b(uong|phai uong)\b.*\bthuoc\b/.test(t)) return true;
  if (/^(cu |lan |dot )?(thuoc|lich thuoc|cu thuoc)( (hom nay|toi nay|sang nay|trua nay|chieu nay|ke tiep|tiep theo))+$/.test(t)) return true;
  if (/\b(cu|lan|dot)\b( thuoc)? (ke tiep|tiep theo)\b/.test(t)) return true;
  return false;
}

/** Câu hỏi về tình trạng sức khoẻ của chính người nói (t đã bỏ dấu): trả về loại câu hỏi hoặc null. */
export function healthTopic(t: string): string | null {
  if (/(nguy co|dot quy|tim mach|co nguy hiem khong|nguy hiem khong)/.test(t)) return 'risk';
  if (/(tuan nay|thang nay|may ngay qua|dao nay).*(do|chup).*(may lan|bao nhieu lan)/.test(t) || /\bdo (may|bao nhieu) lan\b/.test(t)) return 'habit';
  if (/(huyet ap).*(dao nay|tuan nay|may ngay|xu huong|tang khong|giam khong|on dinh|the nao|sao roi|ra sao|co sao khong)/.test(t) || /(dao nay|tuan nay).*(huyet ap)/.test(t)) return 'trend';
  if (/(tinh trang|suc khoe).*(cua toi|cua con|hien tai|hom nay|the nao|ra sao|sao roi)/.test(t) || /^(suc khoe|tinh trang) (cua )?(toi|con)/.test(t) || /^(toi|con) (co )?khoe khong/.test(t)) return 'general';
  if (/(dau dau|chong mat|mat ngu|uong thuoc gi|an gi (tot|co loi)|co sao khong|bi benh gi|benh gi)/.test(t)) return 'other';
  return null;
}

/** Lệnh ngắn, rõ ràng không cần gọi LLM (tiết kiệm tiền + giảm độ trễ). */
type Fast = { intent: string; feature?: string; content?: string; recipient?: string; say?: string; verb?: string; chips?: string[]; sayClass?: SayClass };

const SEND_VERB = /^(nhan tin|nhan|gui tin nhan|gui tin|gui|bao|noi|hoi|tra loi)( cho| den| voi)?$/;
const SEND_SEP = new Set(['rang', 'la', 'noi', 'nhe']);

/** "nhắn cho con trai là mai bác về", "hỏi Hải ăn cơm chưa", "bảo Lan là bác khoẻ", "nói với Hải mai bác ghé":
 *  tách động từ / người nhận / nội dung bằng luật, không gọi LLM. Người nhận phải khớp CHÍNH XÁC danh bạ (hoặc là cách gọi
 *  họ hàng); khớp gần để LLM và bước hỏi lại xử lý. */
export function fastSend(orig: string, contacts: Contact[], roomId?: string | null): Fast | null {
  const words = orig.trim().split(/\s+/).filter(Boolean);
  const nw = words.map(norm);
  if (nw.some((w) => !w || w.includes(' '))) return null;
  if (nw.join(' ') === 'nhan tin' || nw.join(' ') === 'gui tin nhan' || nw.join(' ') === 'gui tin') return { intent: 'send_message' };
  // động từ: 1–4 từ đầu (+ "cho"/"đến"/"với")
  let verbEnd = -1;
  for (let k = 1; k <= 4 && k < nw.length; k++) {
    if (SEND_VERB.test(nw.slice(0, k).join(' '))) verbEnd = k;
  }
  if (verbEnd < 0) return null;
  const i = verbEnd;
  const verbWord = nw[0] === 'hoi' ? 'hoi' : nw[0] === 'bao' ? 'bao' : nw[0] === 'noi' ? 'noi' : 'nhan';
  const verb = verbWord === 'nhan' ? undefined : verbWord;
  const exactOne = (ph: string) => resolveRecipient(ph, contacts, roomId, { fuzzy: false }).kind === 'one';

  let sep = -1;
  for (let k = i + 1; k < nw.length && k <= i + 4; k++) {
    if (SEND_SEP.has(nw[k])) { sep = k; break; }
  }
  if (sep >= 0) {
    if (sep - i < 1 || sep - i > 4) return null;
    const recipient = words.slice(i, sep).join(' ');
    const rr = resolveRecipient(recipient, contacts, roomId);
    if (rr.kind === 'none' && !isKinship(recipient)) return null;
    const content = words.slice(sep + 1).join(' ');
    if (content.length < 2) return null;
    return { intent: 'send_message', recipient, content, verb };
  }
  // "nhắn cho cô Hoa", "nhắn chú Ba mai ghé": họ hàng + tên viết hoa là MỘT người nhận.
  if (isKinship(words[i] ?? '') && words[i + 1] && /^\p{Lu}/u.test(words[i + 1]) && !SEND_SEP.has(nw[i + 1])) {
    const named = words[i + 1];
    const recipient = exactOne(named) ? named : `${words[i]} ${named}`;
    return { intent: 'send_message', recipient, content: words.slice(i + 2).join(' '), verb };
  }
  // Không có "là/rằng": thử cụm tên dài nhất (tối đa 3 từ) khớp chính xác, phần còn lại là nội dung ("hỏi Hải ăn cơm chưa").
  const rest = words.length - i;
  for (let k = Math.min(3, rest); k >= 1; k--) {
    const ph = words.slice(i, i + k).join(' ');
    if (!(exactOne(ph) || isKinship(ph))) continue;
    const content = words.slice(i + k).join(' ');
    if (k < rest && content.length < 2) continue;
    return { intent: 'send_message', recipient: ph, content, verb };
  }
  // "nhắn cho Lan" (chỉ tên, nội dung hỏi sau): khớp cả gần đúng như trước (chỉ với "nhắn/gửi", không với hỏi/bảo/nói).
  if (!verb && rest >= 1 && rest <= 4) {
    const recipient = words.slice(i).join(' ');
    const rr = resolveRecipient(recipient, contacts, roomId);
    if (rest <= 2 && (rr.kind !== 'none' || isKinship(recipient))) return { intent: 'send_message', recipient, content: '', verb };
  }
  return null;
}

/** Chào tạm biệt (t đã bỏ dấu). Chỉ nhận câu ngắn, để "nhắn cho Lan là tạm biệt nhé" không làm Vy tự tắt. */
export function isGoodbye(t: string): boolean {
  if (t.split(' ').length > 6) return false;
  return /^(vy |co vy |em vy )?(cam on )?(vy |con |em )?(chao )?(tam biet|bye|bye bye|hen gap lai|chao nhe|chao nha|tat vy di|dong vy lai|ket thuc di|vy nghi di|thoi nghi di)( vy| con| em| nhe| nha| a| nghen| nhi| nhoe)*$/.test(t);
}

const GREETING = /^(xin chao|chao|alo|hello|hi)( vy| co vy| em vy| ban| con)?( a| nhe)?$|^vy( oi)?( a)?$/;
const THANKS = /^(cam on|cam on vy|cam on con|cam on em)( nhieu| a| nhe| lam)*$/;
const NOT_SUPPORTED = /^(goi video)/;

const PRON = '(toi|bac|co|chu|ong|ba|anh|chi|em|con)';
const LEAD_FILLER = new RegExp(`^((u|um|uhm|uh|o|a|da|vang|roi|the|thi|ma|vay|nao|ok|okay|nay|vy oi|vy|lam on|cho ${PRON}|giup ${PRON}|${PRON} muon|${PRON} can)\\s+)+`);
const TRAIL_FILLER = new RegExp(`(\\s+(cho ${PRON}|giup ${PRON}|de ${PRON} (xem|nghe)|di|nhe|nha|a|ne|nao|voi|luon|ngay|duoc khong|dum))+$`);

/** Lời nói thật hay thừa đệm/đuôi ("ừ rồi mở màn hình huyết áp cho bác đi"): gọt về lệnh gọn trước khi so luật nhanh.
 *  Chỉ dùng cho luật nhanh; nội dung tin nhắn và phần gửi vẫn dùng câu gốc. t đã bỏ dấu. */
export function tidy(t: string): string {
  let s = t.replace(LEAD_FILLER, '').replace(TRAIL_FILLER, '').trim();
  // "mở cho tôi bài nhạc xưa" → "mở bài nhạc xưa"; "mở màn hình huyết áp" → "mở huyết áp"
  s = s.replace(new RegExp(`^(mo|bat|phat|nghe|xem|cho) cho ${PRON}\\s+`), '$1 ');
  s = s.replace(/^(mo|vao|xem|chuyen (?:sang|qua|den)) (?:man hinh|trang|phan|muc|tab) /, '$1 ');
  return s || t;
}

function fastIntent(t0: string, orig: string, contacts: Contact[], roomId: string | null | undefined, hon: string, ctx?: UiContext): Fast | null {
  // gọi điện: kiểm tra trước các luật "không hỗ trợ"
  const callee = callTarget(t0);
  if (callee !== null) return { intent: 'call_contact', recipient: callee };
  if (GREETING.test(t0)) return { intent: 'chitchat', say: `Dạ, con chào ${hon} ạ. ${hon[0].toUpperCase()}${hon.slice(1)} cần con giúp gì ạ?` };
  if (THANKS.test(t0)) return { intent: 'chitchat', say: 'Dạ, không có gì ạ.' };
  // "Trả lời" / "trả lời là dạ" ngay sau khi Vy đọc tin: trả lời đúng người vừa nhắn (trí nhớ ngắn hạn do app gửi).
  const replyTo = ctx?.last?.replyTo;
  if (replyTo) {
    if (/^tra loi(?: lai)?(?: di| nhe| nha)?$/.test(t0)) return { intent: 'send_message', recipient: replyTo, content: '' };
    const rm = orig.trim().match(/^tr[ảa] l[ờo]i\s+(?:là|rằng|la|rang)\s+(.{1,300})$/i);
    if (rm) return { intent: 'send_message', recipient: replyTo, content: rm[1].trim() };
    const qm = orig.trim().match(/^tr[ảa] l[ờo]i\s+(dạ|vâng|được|ok|okay|rồi|cảm ơn|có|không|chưa|khoẻ|khỏe|tốt)(?:\s+(.{0,100}))?$/i);
    if (qm) return { intent: 'send_message', recipient: replyTo, content: `${qm[1]}${qm[2] ? ' ' + qm[2] : ''}`.trim() };
  }
  // Việc hằng ngày và kịch bản an toàn (giờ, ngày, nhắc giờ, cỡ chữ, ngưỡng huyết áp, thuốc nguy hiểm, tâm sự).
  const dr = dailyReply(t0, orig, hon, clock());
  if (dr) {
    return dr.kind === 'say'
      ? { intent: 'chitchat', say: dr.say, chips: dr.chips, sayClass: dr.important ? 'important' : 'other' }
      : { intent: dr.intent, content: dr.content };
  }
  // Gửi ảnh/video bằng giọng chưa làm được: nói thật và đưa người dùng tới khung chat.
  if (/^(?:gui|nhan|chia se)(?: cho [a-z ]{2,24})? (?:anh|hinh|hinh anh|tam anh|buc anh|video|tap tin|tai lieu)\b|^(?:gui|nhan|chia se) (?:anh|hinh|hinh anh|tam anh|buc anh)\b/.test(t0)) {
    return { intent: 'chitchat', say: `Dạ, con chưa gửi ảnh hay video bằng giọng được ạ. ${cap(hon)} mở khung chat rồi bấm nút gửi ảnh giúp con nhé.`, chips: ['Mở tin nhắn'], sayClass: 'other' };
  }
  // "Gửi lại", "nhắn lại": chưa nói gửi cho ai thì hỏi người nhận, không đoán.
  if (/^(?:gui|nhan) lai(?: nua| di)?$/.test(t0)) return { intent: 'send_message' };
  if (NOT_SUPPORTED.test(t0)) return { intent: 'unsupported' };
  const send = fastSend(orig, contacts, roomId);
  if (send) return send;
  const t = tidy(t0);
  if (/^(ve )?(trang chu|man hinh chinh)$/.test(t) || /^ve trang chu/.test(t)) return { intent: 'go_home' };
  if (/^(quay lai|tro lai|lui lai)( a| nhe)?$/.test(t)) return { intent: 'go_back' };
  // Vai trò Gia đình: "huyết áp của mẹ", "mẹ uống thuốc chưa", "xem cảnh báo" hỏi về người đang theo dõi, không phải về chính mình.
  if (ctx?.role === 'family') {
    const fam = familyQuery(t) ?? familyQuery(t0);
    if (fam) return { intent: 'family_info', content: `${fam.topic}|${fam.subject}` };
  }
  const bpHist = bpHistoryQuery(t) ?? bpHistoryQuery(t0);
  if (bpHist) return { intent: 'read_bp', content: bpHist };
  const scr = screenIntent(t) ?? screenIntent(t0);
  if (scr && !(scr === 'alerts' && ctx?.role !== 'family')) return { intent: 'open_screen', content: scr };
  if (skipDoseQuery(t)) return { intent: 'skip_dose' };
  if (/(xem|mo|vao).*(lich su|bieu do).*(huyet ap)/.test(t) || /^(xem|mo|vao|chuyen (sang|qua|den)) (theo doi )?huyet ap$/.test(t)) return { intent: 'show_bp' };
  if (/(huyet ap).*(bao nhieu|gan nhat|hom nay|vua do)/.test(t) || /(doc|cho biet).*(huyet ap)/.test(t)) return { intent: 'read_bp' };
  const bp = parseBp(t);
  if (bp) {
    if (!bp.ok) return { intent: 'chitchat', say: `Dạ, con nghe số đo chưa hợp lý. ${cap(hon)} đọc lại số huyết áp giúp con nhé.` };
    return { intent: 'record_bp', content: `${bp.sys},${bp.dia},${bp.pulse ?? ''}` };
  }
  if (/^(doc|nghe|cho nghe|xem) (tin nhan|tin)( moi| gan day| vua toi)?$|^(co|con) tin (nhan )?(moi )?(nao|khong)$|^ai (vua )?(nhan|gui)( tin)?( cho (toi|bac|con|co|chu))?$/.test(t))
    return { intent: 'read_messages' };
  if (markDoseQuery(t)) return { intent: 'mark_dose' };
  if (snoozeDoseQuery(t)) return { intent: 'snooze_dose' };
  if (forgotQuery(t)) return { intent: 'read_meds', content: 'forgot' };
  if (medsQuery(t)) return { intent: 'read_meds' };
  const hs = healthTopic(t);
  if (hs) return { intent: 'health_status', content: hs };
  if (/\b(do|chup|doc)\b.*\b(huyet ap|may do)\b/.test(t) || /^do huyet ap/.test(t)) return { intent: 'measure_bp' };
  if (/^(mo|vao|xem) (tin nhan|chat|tro chuyen)( a| nhe)?$/.test(t)) return { intent: 'open_feature', feature: 'chat' };
  if (/^(mo|vao|chup|quet) (ocr|doc so lieu|so lieu)( a| nhe)?$/.test(t)) return { intent: 'open_feature', feature: 'ocr' };
  if (/^(mo|vao) (giai tri|youtube)( a| nhe)?$/.test(t)) return { intent: 'open_feature', feature: 'fun' };
  const playerOpen = ctx?.player?.open === true;
  const habit = ctx?.habit;
  // "Đừng gợi ý nữa": tắt gợi ý nhạc/video chủ động (nói được ở mọi màn).
  if (/^(?:(?:dung|khong can|thoi dung|khoi|dung co) (?:goi y|hoi|nhac)(?: (?:nghe nhac|nhac|video|giai tri|xem video))?(?: nua)?|tat (?:goi y|goi y nhac|goi y video))$/.test(t)) {
    return { intent: 'video_control', content: 'suggest_off' };
  }
  // Cuộn màn hình và đọc danh sách ("lướt xuống để tôi xem mấy video khác").
  const sc = scrollIntent(t);
  if (sc) return { intent: 'scroll', content: sc };
  if (readListIntent(t)) return { intent: 'read_list', content: 'next' };
  // Khen/chê bài đang phát: nhớ để lần sau ưu tiên hoặc không mở lại.
  if (playerOpen) {
    const fb = videoFeedback(t);
    if (fb) return { intent: 'video_control', content: fb };
  }
  // Nhớ lại: "mở lại bài lúc nãy", "xem tiếp", "bài tôi thích", "như mọi khi" (app trả lời bằng trí nhớ trên máy).
  const recall = videoRecall(t, playerOpen);
  if (recall) {
    if (recall === '@last' && playerOpen) return { intent: 'video_control', content: 'previous' };
    // "Như mọi khi" mà chưa biết thói quen thì hỏi (có gợi ý chạm được) thay vì mở bừa.
    if (recall === '@habit') {
      return habit?.top
        ? { intent: 'play_video', content: `@habit:${habit.top}` }
        : { intent: 'play_video', content: '' };
    }
    return { intent: 'play_video', content: recall };
  }
  const ctl = videoControl(t);
  if (ctl) {
    // "Tiếp tục" khi chưa phát gì mà có bài xem dở: mở tiếp bài dở thay vì báo "chưa có video".
    if (ctl === 'play' && !playerOpen && habit?.resume) return { intent: 'play_video', content: '@resume' };
    return { intent: 'video_control', content: ctl };
  }
  const vi = videoIntent(t);
  if (vi?.kind === 'play') return { intent: 'play_video', content: vi.query };
  if (vi?.kind === 'ask') {
    // "Mở cái gì đó": đã có thói quen thì đoán và nói rõ đã chọn gì, không hỏi.
    if (vi.tag === 'general') {
      const topic = habitTopicFor(habit, false);
      if (topic) return { intent: 'play_video', content: `@habit:${topic}` };
    }
    const chips = vi.tag === 'general' || vi.tag === 'open' ? personalChips(vi.chips, habit) : vi.chips;
    return { intent: 'play_video', content: '', say: vi.say(hon), chips };
  }
  const video = videoQuery(t);
  if (video !== null) {
    if (video === '') {
      const topic = habitTopicFor(habit, /\b(nhac|bai hat|ca khuc)\b/.test(t));
      if (topic) return { intent: 'play_video', content: `@habit:${topic}` };
      if (habit?.topics.length) return { intent: 'play_video', content: '', chips: personalChips(['Nhạc xưa', 'Tin tức', 'Cải lương'], habit) };
    }
    return { intent: 'play_video', content: video };
  }
  if (/(giup|lam duoc gi|huong dan|biet lam gi|co the lam)/.test(t) && t.split(' ').length <= 8) return { intent: 'help' };
  return null;
}

// ---------- phân giải người nhận ----------

type Resolve = { kind: 'one'; contact: Contact; fuzzy?: boolean } | { kind: 'many'; list: Contact[] } | { kind: 'none' };

const KINSHIP = /^(con trai|con gai|con|chau|chau trai|chau gai|bo|ba|me|mam|vo|chong|anh|chi|em|ong|ba noi|ba ngoai|cu|co|chu|bac|di|duong|cau|mo)$/;

export function isKinship(phrase: string): boolean {
  const n = norm(phrase);
  return KINSHIP.test(n) || /^(con|chau) (trai|gai|ut|dau|re)$/.test(n);
}

export function resolveRecipient(phrase: string, contacts: Contact[], roomId?: string | null, opts: { fuzzy?: boolean } = {}): Resolve {
  const p = norm(phrase);
  if (!p) {
    const cur = roomId ? contacts.find((c) => c.id === roomId) : undefined;
    return cur ? { kind: 'one', contact: cur } : { kind: 'none' };
  }
  // 1) bí danh đã học
  const byAlias = contacts.filter((c) => (c.aliases ?? []).some((a) => norm(a) === p));
  if (byAlias.length === 1) return { kind: 'one', contact: byAlias[0] };
  if (byAlias.length > 1) return { kind: 'many', list: byAlias };
  // 2) khớp chính xác tên / username
  const exact = contacts.filter((c) => norm(c.name) === p || (c.username && norm(c.username) === p));
  if (exact.length === 1) return { kind: 'one', contact: exact[0] };
  if (exact.length > 1) return { kind: 'many', list: exact };
  if (opts.fuzzy === false) return { kind: 'none' };
  // 3) khớp một phần theo từ / sai khác nhỏ (nghe nhầm)
  const scored = contacts
    .map((c) => {
      const names = [norm(c.name), c.username ? norm(c.username) : ''].filter(Boolean);
      let best = 99;
      for (const nm of names) {
        if (nm.includes(p) || p.includes(nm)) best = Math.min(best, 0);
        for (const tok of nm.split(' ')) {
          const lim = tok.length <= 4 ? 1 : 2;
          for (const pt of p.split(' ')) {
            const d = lev(tok, pt);
            if (d <= lim) best = Math.min(best, d);
          }
        }
        best = Math.min(best, lev(nm, p) <= (nm.length <= 5 ? 1 : 2) ? lev(nm, p) : 99);
      }
      return { c, best };
    })
    .filter((x) => x.best < 99)
    .sort((a, b) => a.best - b.best);
  if (!scored.length) return { kind: 'none' };
  const top = scored.filter((x) => x.best === scored[0].best);
  return top.length === 1 ? { kind: 'one', contact: top[0].c, fuzzy: true } : { kind: 'many', list: top.map((x) => x.c) };
}

/** Đồng hồ (thay được khi kiểm thử): giờ, ngày, nhắc giờ. */
let clock: () => Date = () => new Date();
export function setClock(f: () => Date): void {
  clock = f;
}

// ---------- registry ----------

const REQUIRED: Record<string, string[]> = {
  send_message: ['recipient', 'content'],
  open_chat: ['recipient'],
  open_feature: ['feature'],
  play_video: ['content'],
  video_control: ['content'],
  scroll: [], read_list: [], set_reminder: [], adjust_setting: [], open_screen: [], skip_dose: [], family_info: [], measure_bp: [], show_bp: [], read_bp: [], read_meds: [], mark_dose: [], snooze_dose: [], record_bp: [], read_messages: [], call_contact: [], health_status: [], go_back: [], go_home: [], help: [], chitchat: [],
};
const NEEDS_CONFIRM = new Set(['send_message', 'record_bp']);
export const INTENT_LIST = [...Object.keys(REQUIRED), 'unsupported'];
/** Ý định do bộ ghép với màn hình tạo ra (không nằm trong INTENT_LIST để mô hình không tự chọn). Có thể quay lại trong `state.task` khi chờ xác nhận. */
export const UI_INTENTS = ['invoke_control', 'choose_item', 'point_control', 'sos_start'];

/** Khẩn cấp: nói thẳng, kèm hai nút gọi 115 và báo SOS. Không tự gọi, không tự bấm SOS (nguyên tắc 20/11). */
function emergencyDecision(hon: string): Decision {
  return mk({ action: 'answer', intent: 'emergency', say: S.emergency(hon), sayClass: 'emergency', chips: ['Gọi 115', 'Báo SOS'] });
}

function mk(p: Partial<Decision> & Pick<Decision, 'action' | 'say'>): Decision {
  return {
    intent: null, task: null, pending: null, expects: 'none', choices: [], sayClass: 'static',
    expectsReply: false, chips: [], aliasPhrase: null, ...p,
  };
}

const ORD: Record<string, number> = { mot: 0, '1': 0, dau: 0, nhat: 0, hai: 1, '2': 1, sau: 1, ba: 2, '3': 2 };

// ---------- bước hội thoại ----------

/** Bước hội thoại + (nếu có [refine]) chuẩn hoá nội dung tin nhắn ngay trước khi hỏi/gửi. Chỉ chuẩn hoá khi nội dung mới hoặc vừa được sửa. */
export async function step(
  input: { text: string; state: DState; ui: Ui; lowConfidence?: boolean },
  nlu: Nlu,
  refine?: Refine,
): Promise<Decision> {
  const d = await stepCore(input, nlu);
  if (!refine || d.action !== 'confirm' || d.intent !== 'send_message' || !d.task) return d;
  const raw = d.task.slots.content ?? '';
  if (!raw || d.task.slots.refined_from === raw) return d;
  let out = raw;
  try {
    out = (await refine({ content: raw, recipient: d.task.slots.recipient_spoken || d.task.slots.recipient_name || '', verb: d.task.slots.msg_verb })).trim() || raw;
  } catch {
    out = raw;
  }
  const slots: Record<string, string> = { ...d.task.slots, content: out, refined_from: out };
  delete slots.msg_verb; // chỉ dùng cho lần chuẩn hoá đầu; người dùng "sửa" sau đó là lời nguyên văn
  const task: Task = { intent: d.task.intent, slots };
  return { ...d, task, say: confirmSendSay(task, honorificOf(input.ui.honorific)) };
}

/** Câu Vy nói khi xác nhận gửi tin. Tên khớp "gần giống" (nghe nhầm) thì nói rõ để người dùng bắt lỗi. */
export function confirmSendSay(task: Task, hon: string): string {
  const name = task.slots.recipient_name ?? '';
  const content = task.slots.content ?? '';
  const lead = task.slots.recipient_fuzzy ? `Con nghe gần giống tên ${name}. ` : '';
  return `${lead}Con gửi cho ${name}: ${content} ${hon[0].toUpperCase()}${hon.slice(1)} gửi nhé?`;
}

async function stepCore(
  input: { text: string; state: DState; ui: Ui; lowConfidence?: boolean },
  nlu: Nlu,
): Promise<Decision> {
  const { text, state, ui } = input;
  const hon = honorificOf(ui.honorific);
  const contacts = ui.contacts ?? [];
  // Cách nói vùng miền được đưa về chuẩn để mọi luật nhận ra ("coi" = "xem"); nội dung tin nhắn vẫn lấy từ câu gốc.
  const t = dialect(norm(text));
  const expects = state.expects ?? 'command';

  if (!t) return mk({ action: 'ask', say: S.notHeard(hon), expects: expects === 'none' ? 'command' : expects, expectsReply: true, task: state.task ?? null, pending: state.pending ?? null, choices: state.choices ?? [], aliasPhrase: state.aliasPhrase ?? null });

  // 1) khẩn cấp (không áp dụng khi đang đọc nội dung tin nhắn)
  // Người dùng chủ động nói "gọi 115"/"gọi cấp cứu" thì đi đường gọi điện (đếm ngược, nút Huỷ), không phải khẩn cấp phát hiện.
  const explicitCall = callTarget(t) !== null;
  if (expects !== 'free_text' && !explicitCall && EMERGENCY.test(t)) return emergencyDecision(hon);
  // Dấu hiệu mơ hồ ("mệt lắm", "choáng"): hỏi lại MỘT câu có hai nút thay vì báo động ngay. Đang soạn tin nhắn thì bỏ qua.
  if (expects !== 'free_text' && !explicitCall && state.task?.intent !== 'emergency_check' && !/^(nhan|gui|bao|noi|tra loi)\b/.test(t) && !/^hoi (?!choang|met|xay|kho chiu|run|chong|dau du|mat luc)/.test(t) && EMERGENCY_SOFT.test(t)) {
    return mk({
      action: 'confirm', intent: 'emergency_check', task: { intent: 'emergency_check', slots: {} }, expects: 'yes_no', expectsReply: true,
      say: `${cap(hon)} thấy trong người thế nào ạ? ${cap(hon)} có cần con báo người thân hoặc gọi 115 không ạ?`,
      sayClass: 'important', chips: ['Có, giúp con', 'Không sao'],
    });
  }
  // 1b) có hộp thoại đang mở trên màn hình: "đồng ý"/"huỷ"/"ở lại" là nút của hộp thoại, không phải việc đang dở
  if (ui.context?.dialog) {
    const d = uiDecision(text, ui.context, hon);
    if (d) return d;
  }
  // 1c) "đúng rồi" và "dừng" cùng thành "dung" khi bỏ dấu: đang chờ xác nhận thì xét chữ CÓ DẤU, để "đúng rồi" luôn là đồng ý.
  if (expects === 'yes_no' && state.task && !input.lowConfidence && /^đúng( rồi| ạ| vậy| nhé)?[.!]?$/i.test(text.trim())) {
    const tk: Task = { intent: state.task.intent, slots: { ...state.task.slots } };
    return mk({ action: 'execute', intent: tk.intent, task: tk, say: doneSay(tk) });
  }
  // 2) hủy
  // Đang phát video và không có việc dở: "dừng", "dừng lại" là tạm dừng video, không phải huỷ việc (mục I14).
  const stopsVideo = !state.task && ui.context?.player?.open === true && /^(dung|dung lai)( a| nhe| di| roi)?$/.test(t);
  if (CANCEL.test(t) && !stopsVideo) return mk({ action: 'cancel', say: S.cancelled() });
  // "nghe lại từ đầu" khi đang phát video là phát lại bài, không phải nhắc Vy nói lại.
  if (REPEAT.test(t) && t.split(' ').length <= 4 && !(ui.context?.player?.open === true && /\btu dau\b/.test(t))) return mk({ action: 'repeat', say: '' });
  // 2b) tạm biệt: nói một câu chào rồi tự đóng
  if (expects !== 'free_text' && isGoodbye(t)) return mk({ action: 'answer', intent: 'goodbye', say: S.bye(hon), endSession: true });

  let task: Task | null = state.task ? { intent: state.task.intent, slots: { ...state.task.slots } } : null;
  let learnAlias: Decision['learnAlias'];
  let aliasPhrase = state.aliasPhrase ?? null;

  // 3) đang chờ xác nhận
  if (expects === 'yes_no' && task) {
    if (task.intent === 'emergency_check') {
      if (/^(co|vang|da|giup|goi|bao|bao di|giup con|co giup con|can|can giup|cap cuu|goi di)( a| nhe| di| ngay)*$/.test(t)) return emergencyDecision(hon);
      if (/^(khong|khong sao|khong can|binh thuong|toi on|bac on|on roi|khong sao dau|khong sao roi)( a| roi| dau| nhe| con| cam on)*$/.test(t)) {
        return mk({ action: 'answer', intent: 'chitchat', say: `Dạ, vậy ${hon} nghỉ ngơi nhé. Có gì ${hon} nói con ngay ạ.`, sayClass: 'other' });
      }
      task = null; // nói việc khác: coi như lệnh mới
    } else {
      if (YES.test(t) && !input.lowConfidence) {
        return mk({ action: 'execute', intent: task.intent, task, say: doneSay(task) });
      }
      const editWords = matchPrefixWords(t, EDIT_PREFIX);
      if (editWords > 0 && task.intent === 'send_message') {
        const rest = text.trim().split(/\s+/).slice(editWords).join(' ');
        const content = cleanContent(rest.replace(/^(la|rang|nhu sau)\b[:, ]*/i, ''));
        if (content.length >= 2) {
          task.slots.content = content;
          return progress(task, ui, hon, contacts, aliasPhrase, learnAlias);
        }
      }
      if (NO.test(t) || editWords > 0) {
        if (task.intent === 'send_message') {
          delete task.slots.content;
          return mk({ action: 'ask', intent: task.intent, task, pending: 'content', expects: 'free_text', say: S.askContent(hon), expectsReply: true });
        }
        return mk({ action: 'cancel', say: task.intent === 'record_bp' ? `Dạ, con chưa ghi. ${cap(hon)} đọc lại số đo giúp con nhé.` : S.cancelled() });
      }
      // Trả lời khác ("gửi cho Lan đi"...): để NLU xử lý như lệnh mới.
      task = null;
    }
  }

  // 4) đang chờ nội dung tin nhắn: toàn bộ câu là nội dung, KHÔNG phân loại ý định
  if (expects === 'free_text' && task && state.pending) {
    const content = cleanContent(text);
    if (content.length < 1) return mk({ action: 'ask', say: S.notHeard(hon), expects: 'free_text', expectsReply: true, task, pending: state.pending });
    task.slots[state.pending] = content;
    return progress(task, ui, hon, contacts, aliasPhrase, learnAlias);
  }

  // 5) đang chờ chọn người nhận
  if (expects === 'choice' && task && (state.choices ?? []).length) {
    const ch = state.choices!;
    let pick = ch.find((c) => norm(c.name) === t || t.includes(norm(c.name)));
    if (!pick) {
      const w = t.split(' ').find((x) => x in ORD);
      if (w !== undefined && ORD[w] < ch.length) pick = ch[ORD[w]];
    }
    if (pick) {
      const c = contacts.find((x) => x.id === pick!.id);
      if (c) {
        setRecipient(task, c);
        if (aliasPhrase) { learnAlias = { alias: norm(aliasPhrase), contactId: c.id }; aliasPhrase = null; }
        return progress(task, ui, hon, contacts, aliasPhrase, learnAlias);
      }
    }
    return mk({ action: 'ask', intent: task.intent, task, expects: 'choice', choices: ch, say: choiceSay(hon, ch), sayClass: 'other', expectsReply: true, chips: ch.map((c) => c.name) });
  }

  // 6) đang chờ tên người nhận (ví dụ "con trai bác tên là gì")
  if (expects === 'name' && task) {
    const r = resolveRecipient(text, contacts);
    if (r.kind === 'one') {
      setRecipient(task, r.contact, r.fuzzy === true);
      if (aliasPhrase) { learnAlias = { alias: norm(aliasPhrase), contactId: r.contact.id }; aliasPhrase = null; }
      return progress(task, ui, hon, contacts, aliasPhrase, learnAlias);
    }
    if (r.kind === 'many') return askChoice(task, r.list, hon, aliasPhrase);
    return mk({ action: 'ask', intent: task.intent, task, pending: 'recipient', expects: 'name', say: noContactSay(hon, text), sayClass: 'other', expectsReply: true, aliasPhrase, chips: contacts.slice(0, 4).map((c) => c.name) });
  }

  // 6a) SOS nói rõ: bắt đầu đếm ngược 5 giây có nút Huỷ ở app (người thật khởi động; Vy không tự bắt đầu). Bản app cũ chỉ đọc câu hướng dẫn.
  if (sosExplicit(t)) {
    const task: Task = { intent: 'sos_start', slots: {} };
    return mk({
      action: 'execute', intent: 'sos_start', task, sayClass: 'important',
      say: `Dạ, ${hon} giữ nút SOS màu đỏ ở dưới màn hình giúp con nhé.`,
    });
  }

  // 6b) màn hình thật: ghép với điều khiển/danh sách đang hiện (hộp thoại che màn sau)
  if (ui.context) {
    const d = uiDecision(text, ui.context, hon);
    if (d) return d;
  }

  // 7) lệnh mới: luật nhanh → LLM
  const fast = fastIntent(t, text, contacts, ui.roomId, hon, ui.context);
  let nluOut: NluResult | null = null;
  if (fast) {
    let content = fast.content ?? '';
    if (fast.intent === 'play_video' && content && !content.startsWith('@')) content = restoreAccents(text, content);
    nluOut = { intent: fast.intent, recipient: fast.recipient ?? '', content, feature: fast.feature ?? '', say: fast.say ?? '', verb: fast.verb, chips: fast.chips, rule: true, sayClass: fast.sayClass };
  } else {
    try {
      nluOut = await nlu(text, { state, ui, honorific: hon });
    } catch {
      return mk({ action: 'answer', intent: 'error', say: S.trouble(hon) });
    }
  }
  // Lưới an toàn: nội dung tìm video chỉ là tham chiếu ("đầu tiên", "trong danh sách") thì chọn mục đang hiện, không tìm chữ đó.
  if (nluOut.intent === 'play_video' && nluOut.content && isReferentialQuery(nluOut.content)) {
    const ord = ordinalFromText(t);
    const hasList = (ui.context?.lists?.length ?? 0) > 0 && !ui.context?.dialog;
    if (ord !== null && hasList) {
      const d = uiDecision(ord === 'last' ? 'cai cuoi cung' : `so ${ord}`, ui.context!, hon);
      if (d) return d;
    }
    // Không có danh sách để chọn: hỏi lại thay vì mở video tên "đầu tiên".
    nluOut = { ...nluOut, content: '', say: '', chips: undefined };
  }
  const intent = INTENT_LIST.includes(nluOut.intent) ? nluOut.intent : 'unsupported';

  if (intent === 'skip_dose') {
    return mk({
      action: 'confirm', intent, task: { intent, slots: {} }, expects: 'yes_no', expectsReply: true,
      say: `${cap(hon)} muốn bỏ qua cữ thuốc này, đúng không ạ? Nếu ${hon} thấy khó chịu khi uống thuốc thì nên hỏi bác sĩ.`, sayClass: 'important', chips: ['Đúng', 'Không'],
    });
  }
  if (intent === 'unsupported') return mk({ action: 'unsupported', intent, say: S.unsupported(hon), chips: UNSUPPORTED_CHIPS });
  if (intent === 'help') return mk({ action: 'answer', intent, say: S.help(hon) });
  if (intent === 'chitchat') {
    // Lời do mô hình tự sinh: nếu nói về huyết áp mà khuyên điều cấm (đi lại, vận động, đổi thuốc) thì thay bằng câu an toàn.
    const raw = (nluOut.say || '').trim().slice(0, nluOut.rule ? 600 : 200) || S.help(hon);
    const say = nluOut.rule ? raw : guardBpSay(raw, hon);
    return mk({ action: 'answer', intent, say, sayClass: nluOut.sayClass ?? 'other', chips: nluOut.chips ?? [] });
  }

  task = { intent, slots: {} };
  if (nluOut.recipient) {
    task.slots.recipient_text = nluOut.recipient.slice(0, 40);
    task.slots.recipient_spoken = nluOut.recipient.slice(0, 40);
  }
  if (nluOut.verb && intent === 'send_message') task.slots.msg_verb = nluOut.verb;
  if (nluOut.content) task.slots.content = cleanContent(nluOut.content.slice(0, 500));
  if (intent === 'play_video' && !nluOut.content) {
    // Chưa biết xem gì: Vy hỏi một câu riêng theo hoàn cảnh (tâm trạng, giấc ngủ...) kèm gợi ý chạm được.
    if (nluOut.say) task.slots.ask_say = nluOut.say.slice(0, 200);
    if (nluOut.chips?.length) task.slots.ask_chips = nluOut.chips.slice(0, 3).join('|');
  }
  if (intent === 'open_feature') {
    // Mô hình đôi khi chọn "mở một mục" mà quên nói mục nào: lấy từ chính câu người dùng thay vì hỏi lại.
    const f = featureOf(nluOut.feature || '') || featureOf(text);
    if (f) task.slots.feature = f;
  }
  return progress(task, ui, hon, contacts, null, undefined);
}

function cap(h: string): string {
  return `${h[0].toUpperCase()}${h.slice(1)}`;
}

/** Câu Vy nói khi xong một việc đã được xác nhận. */
function doneSay(task: Task): string {
  if (task.intent === 'send_message') return S.sentOk();
  if (task.intent === 'record_bp') return 'Dạ, con ghi rồi ạ.';
  // Bỏ qua cữ: app tự nói kết quả thật (đã ghi hay chưa), không nói trước.
  if (task.intent === 'skip_dose') return '';
  return task.slots.say || S.opened();
}

function actPhrase(c: UiControl, set?: boolean): string {
  if (c.kind === 'toggle') return `${set ? 'bật' : 'tắt'} ${c.label}`;
  if (c.kind === 'tab') return `mở ${c.label}`;
  return `bấm ${c.label}`;
}

function controlSay(c: UiControl, set: boolean | undefined, hon: string): string {
  // `{hon}` trong câu của nút được thay bằng cách xưng hô của người dùng ("Dạ, con ghi {hon} đã uống rồi ạ.").
  if (c.say) return c.say.replaceAll('{hon}', hon);
  if (c.kind === 'toggle') return `Dạ, con ${set ? 'bật' : 'tắt'} ${c.label} rồi ạ.`;
  if (c.kind === 'tab') return `Dạ, con mở ${c.label} rồi ạ.`;
  return `Dạ, con bấm ${c.label} rồi ạ.`;
}

/** Biến kết quả ghép màn hình thành quyết định. Mức xác nhận: 0/1 làm ngay, 2 hỏi lại, 3 không bao giờ bấm. */
export function uiDecision(text: string, ctx: UiContext, hon: string): Decision | null {
  const cmd = resolveUiCommand(text, ctx);
  if (!cmd) return null;
  switch (cmd.kind) {
    case 'choose': {
      const it = cmd.list.items[cmd.n - 1];
      const task: Task = { intent: 'choose_item', slots: { list_id: cmd.list.id, n: String(cmd.n), title: it.title.slice(0, 80) } };
      return mk({ action: 'execute', intent: 'choose_item', task, say: `Dạ, con mở ${it.title.slice(0, 60)} ạ.`, sayClass: 'other' });
    }
    case 'out_of_range':
      return mk({ action: 'answer', intent: 'choose_item', say: `Dạ, con chỉ thấy ${cmd.list.items.length} mục thôi ạ. ${cap(hon)} chọn lại giúp con nhé.`, sayClass: 'other' });
    case 'ambiguous': {
      const names = cmd.options.map((o) => o.label);
      return mk({
        action: 'ask', intent: 'invoke_control', expects: 'command', expectsReply: true,
        say: `Dạ, ${hon} muốn ${names.slice(0, -1).join(', ')} hay ${names[names.length - 1]} ạ?`,
        sayClass: 'other', chips: names,
      });
    }
    case 'refuse': {
      const c = cmd.control;
      if (cmd.why === 'level3') {
        // Mức 3: Vy KHÔNG bấm. App chỉ làm một việc là con trỏ chỉ vào nút (khung sáng); bản app cũ chỉ đọc câu nói.
        const task: Task = { intent: 'point_control', slots: { target_id: c.id, label: c.label.slice(0, 60) } };
        return mk({ action: 'execute', intent: 'point_control', task, say: `Dạ, nút ${c.label} ${hon} tự bấm giúp con nhé. Con không bấm thay được ạ.`, sayClass: 'important' });
      }
      if (cmd.why === 'already') {
        return mk({ action: 'answer', intent: 'refuse_control', say: `Dạ, ${c.label} đang ${c.value ? 'bật' : 'tắt'} rồi ạ.`, sayClass: 'other' });
      }
      return mk({ action: 'answer', intent: 'refuse_control', say: `Dạ, nút ${c.label} bây giờ chưa bấm được ạ.`, sayClass: 'other' });
    }
    case 'invoke': {
      const c = cmd.control;
      const slots: Record<string, string> = { control_id: c.id, label: c.label.slice(0, 60), say: controlSay(c, cmd.set, hon).slice(0, 200) };
      if (cmd.set !== undefined) slots.set = cmd.set ? '1' : '0';
      const task: Task = { intent: 'invoke_control', slots };
      if (c.level === 2) {
        return mk({
          action: 'confirm', intent: 'invoke_control', task, expects: 'yes_no', expectsReply: true,
          say: `${cap(hon)} muốn ${actPhrase(c, cmd.set)}, đúng không ạ?`, sayClass: 'important', chips: ['Đồng ý', 'Hủy'],
        });
      }
      return mk({ action: 'execute', intent: 'invoke_control', task, say: controlSay(c, cmd.set, hon), sayClass: 'other' });
    }
  }
}

function setRecipient(task: Task, c: Contact, fuzzy = false) {
  if (fuzzy) task.slots.recipient_fuzzy = '1';
  else delete task.slots.recipient_fuzzy;
  task.slots.room_id = c.id;
  task.slots.recipient_name = c.name;
  task.slots.recipient_kind = c.kind;
  delete task.slots.recipient_text;
}

function choiceSay(hon: string, ch: { name: string }[]) {
  const names = ch.slice(0, 3).map((c) => c.name);
  return `${hon[0].toUpperCase()}${hon.slice(1)} muốn chọn ${names.slice(0, -1).join(', ')}${names.length > 1 ? ' hay ' : ''}${names[names.length - 1]} ạ?`;
}
function noContactSay(hon: string, name: string) {
  return `Dạ, con chưa thấy ${name.trim().slice(0, 30)} trong danh sách của ${hon}. ${hon[0].toUpperCase()}${hon.slice(1)} nói lại tên giúp con nhé.`;
}

function askChoice(task: Task, list: Contact[], hon: string, aliasPhrase: string | null): Decision {
  const ch = list.slice(0, 3).map((c) => ({ id: c.id, name: c.name }));
  return mk({ action: 'ask', intent: task.intent, task, pending: 'recipient', expects: 'choice', choices: ch, say: choiceSay(hon, ch), sayClass: 'other', expectsReply: true, chips: ch.map((c) => c.name), aliasPhrase });
}

/** Sau khi có thêm thông tin: tính slot còn thiếu và quyết định hỏi / xác nhận / thực hiện. */
function progress(
  task: Task,
  ui: Ui,
  hon: string,
  contacts: Contact[],
  aliasPhrase: string | null,
  learnAlias: Decision['learnAlias'],
): Decision {
  const intent = task.intent;
  const need = REQUIRED[intent] ?? [];

  // người nhận
  if (need.includes('recipient') && !task.slots.room_id) {
    const phrase = task.slots.recipient_text ?? '';
    const r = resolveRecipient(phrase, contacts, ui.roomId);
    if (r.kind === 'one') {
      setRecipient(task, r.contact, r.fuzzy === true);
    } else if (r.kind === 'many') {
      return askChoice(task, r.list, hon, aliasPhrase);
    } else if (!phrase) {
      return mk({ action: 'ask', intent, task, pending: 'recipient', expects: 'name', say: S.askRecipient(hon), expectsReply: true, chips: contacts.slice(0, 4).map((c) => c.name), aliasPhrase });
    } else if (isKinship(phrase)) {
      return mk({ action: 'ask', intent, task, pending: 'recipient', expects: 'name', say: S.askName(hon), expectsReply: true, aliasPhrase: phrase, chips: contacts.slice(0, 4).map((c) => c.name) });
    } else {
      return mk({ action: 'ask', intent, task, pending: 'recipient', expects: 'name', say: noContactSay(hon, phrase), sayClass: 'other', expectsReply: true, aliasPhrase, chips: contacts.slice(0, 4).map((c) => c.name) });
    }
  }
  // nội dung
  if (need.includes('content') && !task.slots.content) {
    const askSay = task.slots.ask_say;
    const askChips = (task.slots.ask_chips ?? '').split('|').filter(Boolean);
    return mk({
      action: 'ask', intent, task, pending: 'content', expects: 'free_text',
      say: intent === 'play_video' ? askSay || S.askVideo(hon) : S.askContent(hon),
      expectsReply: true, aliasPhrase, learnAlias,
      chips: intent === 'play_video' ? (askChips.length ? askChips : ['Nhạc xưa', 'Tin tức', 'Cải lương']) : [],
    });
  }
  if (task.slots.content) {
    delete task.slots.ask_say;
    delete task.slots.ask_chips;
  }
  if (need.includes('feature') && !task.slots.feature) {
    return mk({ action: 'ask', intent, task, pending: 'feature', expects: 'command', say: S.askFeatureMissing(hon), expectsReply: true, chips: ['Tin nhắn', 'Huyết áp', 'Giải trí'] });
  }

  if (intent === 'record_bp') {
    const [sys, dia, pulse] = (task.slots.content ?? '').split(',');
    task.slots.systolic = sys ?? '';
    task.slots.diastolic = dia ?? '';
    task.slots.pulse = pulse ?? '';
    const pl = pulse ? `, mạch ${pulse}` : '';
    return mk({
      action: 'confirm', intent, task, expects: 'yes_no', expectsReply: true,
      say: `Con ghi huyết áp ${sys} trên ${dia}${pl}. ${cap(hon)} nói đúng không ạ?`,
      sayClass: 'important', chips: ['Lưu', 'Sửa', 'Hủy'],
    });
  }
  if (NEEDS_CONFIRM.has(intent)) {
    return mk({
      action: 'confirm', intent, task, expects: 'yes_no', expectsReply: true,
      say: confirmSendSay(task, hon),
      sayClass: 'important', chips: ['Gửi', 'Sửa', 'Hủy'], learnAlias,
    });
  }
  const say = ['read_bp', 'read_meds', 'mark_dose', 'snooze_dose', 'read_messages', 'call_contact', 'scroll', 'read_list', 'set_reminder', 'adjust_setting', 'open_screen', 'family_info'].includes(intent) ? '' : S.opened();
  return mk({ action: 'execute', intent, task, say, learnAlias });
}
