/**
 * استودیو محتوای سازک — لایه ارتباطی فوق‌سریع Google Apps Script (نسخه ۳)
 * متصل به شیت: جدول تحلیل محتوای اینستاگرام آکادمی
 *
 * امکانات کلیدی:
 * - کش سرور ۶۰ ثانیه‌ای (CacheService) + بررسی Hash (unchanged: true) برای لود فوق‌سریع اولیه
 * - محافظت ۱۰۰٪ از فرمول‌های شیت (ستون B پایپ‌لاین، ستون I تقویم، ستون‌های O/U/V/W/Z تحلیل محتوا)
 * - جلوگیری کامل از نوشتن روی ردیف‌های هدر هفته
 * - تشخیص خودکار تب‌های ماه شمسی + ساخت خودکار تب ماه جدید (createMonthSheet) با فرمول و هفته‌بندی کامل
 * - بروزرسانی مستقیم وضعیت ردیف تقویم با تاریخ (updateCalendarRowByDate) برای دستیار صوتی
 */

const SPREADSHEET_ID = '1ka7FmkBIBw07Gt8r0ULJmHaEz4qbsLH5j1CIinQDFSs';
const SECRET_TOKEN = 'SAZAK-2026';

const SHEET_PIPELINE = 'پایپ\u200cلاین تولید محتوا';
const SHEET_ANALYTICS = 'تحلیل محتوا';
const SHEET_DASHBOARD = 'داشبورد تحلیلی';
const SHEET_RANKINGS = 'رتبه\u200cبندی و نمودارها';
const CACHE_KEY = 'SAZAK_ALL_DATA_V3';
const CACHE_TTL_SEC = 60;

const PERSIAN_MONTHS = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'
];
const PERSIAN_WEEKDAYS = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه', 'شنبه'];
const WEEK_ORDINALS = ['اول', 'دوم', 'سوم', 'چهارم', 'پنجم', 'ششم'];

// ==================== توابع کمکی ====================
function toEnDigits(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

function toFaDigits(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

function normalizeText(str) {
  return toEnDigits(str || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function toNumber(val) {
  if (val === null || val === undefined || val === '' || val === '-') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const s = toEnDigits(val).replace(/[,،٪%\s]/g, '');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function normalizePercent(val) {
  if (val === null || val === undefined || val === '' || val === '-') return null;
  const rawStr = String(val).trim();
  const n = toNumber(val);
  if (rawStr.endsWith('%') || rawStr.endsWith('٪')) return Math.round(n * 100) / 100;
  if (n >= 0 && n <= 1) return Math.round(n * 10000) / 100;
  return Math.round(n * 100) / 100;
}

function normalizeJalaliDate(str) {
  const s = toEnDigits(str || '').trim().replace(/-/g, '/');
  const m = s.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!m) return s;
  return `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}`;
}

function getMonthNameFromDate(dateStr) {
  const norm = normalizeJalaliDate(dateStr);
  const m = norm.match(/^\d{4}\/(\d{2})\/\d{2}$/);
  if (!m) return null;
  const idx = parseInt(m[1], 10) - 1;
  return (idx >= 0 && idx < 12) ? PERSIAN_MONTHS[idx] : null;
}

// تبدیل دقیق تاریخ شمسی به میلادی برای محاسبه روز هفته هنگام ساخت تب ماه جدید
function jalaliToGregorian(jy, jm, jd) {
  let gy;
  if (jy > 979) { gy = 1600; jy -= 979; } else { gy = 621; }
  let days = (365 * jy) + (Math.floor(jy / 33) * 8) + Math.floor(((jy % 33) + 3) / 4) + 78 + jd + ((jm < 7) ? (jm - 1) * 31 : ((jm - 7) * 30) + 186);
  gy += 400 * Math.floor(days / 146097);
  days %= 146097;
  if (days > 36524) { gy += 100 * Math.floor(--days / 36524); days %= 36524; if (days >= 365) days++; }
  gy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) { gy += Math.floor((days - 1) / 365); days = (days - 1) % 365; }
  let gd = days + 1;
  const sal_a = [0, 31, ((gy % 4 === 0 && gy % 100 !== 0) || (gy % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm;
  for (gm = 1; gm <= 12 && gd > sal_a[gm]; gm++) gd -= sal_a[gm];
  return new Date(Date.UTC(gy, gm - 1, gd));
}

function isJalaliLeap(jy) {
  const mod = jy % 33;
  return [1, 5, 9, 13, 17, 22, 26, 30].indexOf(mod) !== -1;
}

function daysInJalaliMonth(jy, jm) {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeap(jy) ? 30 : 29;
}

function simpleHash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h) ^ str.charCodeAt(i);
  return (h >>> 0).toString(36);
}

function getSpreadsheet() {
  try { return SpreadsheetApp.openById(SPREADSHEET_ID); }
  catch (e) { return SpreadsheetApp.getActiveSpreadsheet(); }
}

function findSheetByName(ss, targetName) {
  const exact = ss.getSheetByName(targetName);
  if (exact) return exact;
  const normTarget = normalizeText(targetName);
  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    if (normalizeText(sheets[i].getName()) === normTarget) return sheets[i];
  }
  return null;
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function verifyToken(token) {
  if (!SECRET_TOKEN) return true;
  return String(token || '').trim() === SECRET_TOKEN;
}

function invalidateCache() {
  try { CacheService.getScriptCache().remove(CACHE_KEY); } catch (_) {}
}

// ==================== GET ====================
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    if (!verifyToken(params.token)) return jsonResponse({ ok: false, error: 'توکن امنیتی نامعتبر است.' });
    if ((params.action || 'getAll') === 'ping') return jsonResponse({ ok: true, pong: true, time: new Date().toISOString() });

    const forceFresh = params.fresh === '1';
    const clientHash = String(params.hash || '');
    const cache = CacheService.getScriptCache();

    if (!forceFresh) {
      const cached = cache.get(CACHE_KEY);
      if (cached) {
        const h = simpleHash(cached);
        if (clientHash && clientHash === h) return jsonResponse({ ok: true, unchanged: true, hash: h });
        return ContentService.createTextOutput('{"ok":true,"cached":true,"hash":"' + h + '","data":' + cached + '}').setMimeType(ContentService.MimeType.JSON);
      }
    }

    const data = readAllData();
    const serialized = JSON.stringify(data);
    const h = simpleHash(serialized);
    try { if (serialized.length < 95000) cache.put(CACHE_KEY, serialized, CACHE_TTL_SEC); } catch (_) {}

    if (clientHash && clientHash === h) return jsonResponse({ ok: true, unchanged: true, hash: h });
    return ContentService.createTextOutput('{"ok":true,"cached":false,"hash":"' + h + '","data":' + serialized + '}').setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  }
}

// ==================== POST ====================
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);
    if (!verifyToken(payload.token)) return jsonResponse({ ok: false, error: 'توکن امنیتی نامعتبر است.' });

    const action = payload.action;
    let result = null;
    if (action === 'batchSync' && Array.isArray(payload.operations)) {
      const results = [];
      for (let i = 0; i < payload.operations.length; i++) {
        results.push(dispatchMutation(payload.operations[i].action, payload.operations[i].payload || {}));
      }
      result = { batchResults: results };
    } else {
      result = dispatchMutation(action, payload.payload || payload);
    }

    invalidateCache();
    const freshData = payload.skipRefresh ? null : readAllData();
    let hash = '';
    if (freshData) {
      const serialized = JSON.stringify(freshData);
      hash = simpleHash(serialized);
      try { if (serialized.length < 95000) CacheService.getScriptCache().put(CACHE_KEY, serialized, CACHE_TTL_SEC); } catch (_) {}
    }
    return jsonResponse({ ok: true, result: result, hash: hash, data: freshData });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function dispatchMutation(action, data) {
  switch (action) {
    case 'addPipeline': return addPipelineItem(data);
    case 'updatePipeline': return updatePipelineItem(data);
    case 'deletePipeline': return deletePipelineItem(data);
    case 'scheduleToCalendar': return scheduleToCalendar(data);
    case 'updateCalendarRow': return updateCalendarRow(data);
    case 'updateCalendarRowByDate': return updateCalendarRowByDate(data);
    case 'createMonthSheet': return createMonthSheet(data);
    case 'addAnalytics': return upsertAnalyticsRow(data, false);
    case 'upsertAnalytics': return upsertAnalyticsRow(data, true);
    default: throw new Error('عملیات ناشناخته: ' + action);
  }
}

// ==================== خواندن یکپارچه تمام تب‌ها ====================
function readAllData() {
  const ss = getSpreadsheet();
  const monthsObj = readAllMonthSheets(ss);
  return {
    pipeline: readPipeline(ss),
    months: monthsObj.months,
    monthOrder: monthsObj.order,
    analytics: readAnalytics(ss),
    dashboard: readDashboard(ss),
    syncedAt: Utilities.formatDate(new Date(), 'Asia/Tehran', 'yyyy/MM/dd HH:mm')
  };
}

function readPipeline(ss) {
  const ws = findSheetByName(ss, SHEET_PIPELINE);
  if (!ws) return [];
  const lastRow = ws.getLastRow();
  if (lastRow < 7) return [];
  const values = ws.getRange(7, 1, lastRow - 6, 13).getValues();
  const items = [];
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const title = String(row[2] || '').trim();
    if (!title) continue;
    items.push({
      row: i + 7, id: row[0] || (items.length + 1), priority: String(row[1] || 'عادی').trim(),
      title: title, format: String(row[3] || 'ریل').trim(), createdDate: String(row[4] || '').trim(),
      status: String(row[5] || 'ایده / سناریو').trim(),
      coverReady: row[6] === true || String(row[6]).toLowerCase() === 'true',
      editor: String(row[7] || 'تیم تدوین').trim(), recordMin: toNumber(row[8]), editMin: toNumber(row[9]),
      targetDate: String(row[10] || '').trim(),
      transferred: row[11] === true || String(row[11]).toLowerCase() === 'true',
      notes: String(row[12] || '').trim()
    });
  }
  return items;
}

function readAllMonthSheets(ss) {
  const months = {}, order = [];
  const sheets = ss.getSheets();
  for (let s = 0; s < sheets.length; s++) {
    const name = sheets[s].getName().trim();
    if (PERSIAN_MONTHS.indexOf(name) === -1) continue;
    const ws = sheets[s];
    const maxRow = Math.min(ws.getLastRow(), 150);
    if (maxRow < 5) continue;
    const summaryRow = ws.getRange(2, 1, 1, 10).getValues()[0];
    const bodyValues = ws.getRange(5, 1, maxRow - 4, 10).getValues();
    const rows = [];
    let currentWeek = '';
    for (let i = 0; i < bodyValues.length; i++) {
      const r = bodyValues[i];
      const a = String(r[0] || '').trim(), b = String(r[1] || '').trim(), d = String(r[3] || '').trim();
      if (a.indexOf('🗓') === 0 || (a.indexOf('هفته') !== -1 && !b)) {
        currentWeek = a;
        rows.push({ row: i + 5, isWeekHeader: true, weekTitle: a });
        continue;
      }
      if (!a && !b && !d) continue;
      const rec = toNumber(r[6]), edt = toNumber(r[7]);
      rows.push({
        row: i + 5, isWeekHeader: false, week: currentWeek, weekday: a, publishDate: b,
        produceDate: String(r[2] || '').trim(), title: d, format: String(r[4] || '').trim(),
        status: String(r[5] || '').trim(), recordMin: rec, editMin: edt, totalMin: toNumber(r[8]) || (rec + edt),
        notes: String(r[9] || '').trim()
      });
    }
    months[name] = {
      summary: {
        published: toNumber(summaryRow[0]), trial: toNumber(summaryRow[2]), pending: toNumber(summaryRow[4]),
        recordMin: toNumber(summaryRow[6]), editMin: toNumber(summaryRow[7]), totalMin: toNumber(summaryRow[8])
      },
      rows: rows
    };
    order.push(name);
  }
  return { months: months, order: order };
}

function readAnalytics(ss) {
  const ws = findSheetByName(ss, SHEET_ANALYTICS);
  if (!ws) return [];
  const lastRow = ws.getLastRow();
  if (lastRow < 3) return [];
  const values = ws.getRange(3, 1, lastRow - 2, 28).getValues();
  const rows = [];
  for (let i = 0; i < values.length; i++) {
    const r = values[i];
    const topic = String(r[4] || '').trim();
    if (!topic) continue;
    rows.push({
      row: i + 3, id: r[0] || (rows.length + 1), weekday: String(r[1] || '').trim(),
      date: String(r[2] || '').trim(), format: String(r[3] || 'ریلز').trim(), topic: topic,
      duration: toNumber(r[5]), hook: String(r[6] || '').trim(), summary: String(r[7] || '').trim(),
      cta: String(r[8] || '').trim(), pillar: String(r[9] || 'سایر').trim(), ctaType: String(r[10] || 'سایر').trim(),
      views: toNumber(r[11]), reach: toNumber(r[12]), avgWatch: toNumber(r[13]), retention: normalizePercent(r[14]),
      likes: toNumber(r[15]), comments: toNumber(r[16]), shares: toNumber(r[17]), saves: toNumber(r[18]),
      followers: toNumber(r[19]), engagement: normalizePercent(r[20]), conversion: normalizePercent(r[21]),
      viralScore: normalizePercent(r[22]), nonFollowerPct: normalizePercent(r[23]),
      profileVisits: toNumber(r[24]), profileConvPct: normalizePercent(r[25]), reposts: toNumber(r[26]),
      notes: String(r[27] || '').trim()
    });
  }
  return rows;
}

function readDashboard(ss) {
  const ws = findSheetByName(ss, SHEET_DASHBOARD);
  const out = {
    reviewDate: '', kpis: { followers: 0, totalPosts: 0, medianViews: 0, healthScore: '-', views30d: 0, followers30d: 0 },
    topPosts: [], weakPosts: [], stopScale: [], profileAudit: [],
    rankingHighlights: { highestEngagement: '-', mostFollowers: '-', top10AvgEngagement: 0 }
  };
  if (ws) {
    const maxR = Math.min(ws.getLastRow(), 80);
    const v = ws.getRange(1, 1, maxR, 7).getValues();
    const get = (r, c) => (v[r - 1] && v[r - 1][c - 1] !== undefined) ? v[r - 1][c - 1] : '';
    out.reviewDate = String(get(4, 1) || '').trim();
    out.kpis = {
      followers: toNumber(get(6, 1)), totalPosts: toNumber(get(6, 3)), medianViews: toNumber(get(6, 5)),
      healthScore: String(get(6, 7) || '-').trim(), views30d: toNumber(get(9, 5)), followers30d: toNumber(get(9, 7))
    };
    for (let r = 14; r <= 18; r++) {
      const title = String(get(r, 2) || '').trim();
      if (title) out.topPosts.push({ rank: get(r, 1), title, medianRatio: String(get(r, 3) || '-').trim(), sharesPer1k: String(get(r, 4) || '-').trim(), savesPer1k: String(get(r, 5) || '-').trim(), followersPer1k: String(get(r, 6) || '-').trim(), reason: String(get(r, 7) || '').trim() });
    }
    for (let r = 22; r <= 26; r++) {
      const title = String(get(r, 2) || '').trim();
      if (title) out.weakPosts.push({ rank: get(r, 1), title, medianRatio: String(get(r, 3) || '-').trim(), sharesPer1k: String(get(r, 4) || '-').trim(), followersPer1k: String(get(r, 6) || '-').trim(), reason: String(get(r, 7) || '').trim() });
    }
    for (let r = 49; r <= 53; r++) {
      const stopTxt = String(get(r, 1) || '').trim(), scaleTxt = String(get(r, 5) || '').trim();
      if (stopTxt || scaleTxt) out.stopScale.push({ stop: stopTxt, priority: String(get(r, 4) || '').trim(), scale: scaleTxt });
    }
    for (let r = 57; r <= 68; r++) {
      const sec = String(get(r, 2) || '').trim();
      if (sec) out.profileAudit.push({ section: sec, score: toNumber(get(r, 3)), max: toNumber(get(r, 4)), status: String(get(r, 6) || '').trim(), tip: String(get(r, 7) || '').trim() });
    }
  }
  const wsR = findSheetByName(ss, SHEET_RANKINGS);
  if (wsR && wsR.getLastRow() >= 5) {
    const r5 = wsR.getRange(5, 1, 1, 7).getValues()[0];
    out.rankingHighlights = { highestEngagement: String(r5[0] || '-').trim(), mostFollowers: String(r5[2] || '-').trim(), top10AvgEngagement: normalizePercent(r5[5]) || 0 };
  }
  return out;
}

// ==================== پایپ‌لاین ====================
function addPipelineItem(data) {
  const ss = getSpreadsheet();
  const ws = findSheetByName(ss, SHEET_PIPELINE);
  if (!ws) throw new Error('تب پایپ‌لاین تولید محتوا یافت نشد.');
  const title = String(data.title || '').trim();
  if (!title) throw new Error('عنوان محتوا الزامی است.');

  const lastRow = Math.max(ws.getLastRow(), 7);
  const colC = ws.getRange(7, 3, lastRow - 6, 1).getValues();
  let targetRow = -1;
  for (let i = 0; i < colC.length; i++) {
    if (!String(colC[i][0] || '').trim()) { targetRow = i + 7; break; }
  }
  if (targetRow === -1) {
    targetRow = lastRow + 1;
    ws.getRange(lastRow, 1, 1, 13).copyTo(ws.getRange(targetRow, 1, 1, 13), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    const prevFormulaB = ws.getRange(lastRow, 2).getFormula();
    if (prevFormulaB) ws.getRange(lastRow, 2).copyTo(ws.getRange(targetRow, 2), SpreadsheetApp.CopyPasteType.PASTE_FORMULA, false);
    const prevId = toNumber(ws.getRange(lastRow, 1).getValue());
    ws.getRange(targetRow, 1).setValue(prevId ? prevId + 1 : targetRow - 6);
  }
  if (data.priorityOverride) ws.getRange(targetRow, 2).setValue(String(data.priorityOverride));
  ws.getRange(targetRow, 3).setValue(title);
  ws.getRange(targetRow, 4).setValue(data.format || 'ریل');
  ws.getRange(targetRow, 5).setValue(data.createdDate || '');
  ws.getRange(targetRow, 6).setValue(data.status || 'ایده / سناریو');
  ws.getRange(targetRow, 7).setValue(Boolean(data.coverReady));
  ws.getRange(targetRow, 8).setValue(data.editor || 'تیم تدوین');
  ws.getRange(targetRow, 9).setValue(data.recordMin ? toNumber(data.recordMin) : '');
  ws.getRange(targetRow, 10).setValue(data.editMin ? toNumber(data.editMin) : '');
  ws.getRange(targetRow, 11).setValue(data.targetDate || '');
  ws.getRange(targetRow, 12).setValue(Boolean(data.transferred));
  ws.getRange(targetRow, 13).setValue(data.notes || '');
  return { row: targetRow, title: title };
}

function updatePipelineItem(data) {
  const ss = getSpreadsheet();
  const ws = findSheetByName(ss, SHEET_PIPELINE);
  if (!ws) throw new Error('تب پایپ‌لاین تولید محتوا یافت نشد.');
  let targetRow = toNumber(data.row);
  if (targetRow < 7 && data.matchTitle) {
    const normQ = normalizeText(data.matchTitle);
    const colC = ws.getRange(7, 3, Math.max(1, ws.getLastRow() - 6), 1).getValues();
    for (let i = 0; i < colC.length; i++) {
      const t = normalizeText(colC[i][0]);
      if (t && (t === normQ || t.indexOf(normQ) !== -1 || normQ.indexOf(t) !== -1)) { targetRow = i + 7; break; }
    }
  }
  if (targetRow < 7) throw new Error('ردیف مورد نظر در پایپ‌لاین پیدا نشد.');

  if (data.priorityOverride) ws.getRange(targetRow, 2).setValue(String(data.priorityOverride));
  if (data.title !== undefined) ws.getRange(targetRow, 3).setValue(String(data.title).trim());
  if (data.format !== undefined) ws.getRange(targetRow, 4).setValue(String(data.format));
  if (data.createdDate !== undefined) ws.getRange(targetRow, 5).setValue(String(data.createdDate));
  if (data.status !== undefined) ws.getRange(targetRow, 6).setValue(String(data.status));
  if (data.coverReady !== undefined) ws.getRange(targetRow, 7).setValue(Boolean(data.coverReady));
  if (data.editor !== undefined) ws.getRange(targetRow, 8).setValue(String(data.editor));
  if (data.addRecordMin !== undefined) ws.getRange(targetRow, 9).setValue(toNumber(ws.getRange(targetRow, 9).getValue()) + toNumber(data.addRecordMin));
  else if (data.recordMin !== undefined) ws.getRange(targetRow, 9).setValue(data.recordMin === '' ? '' : toNumber(data.recordMin));
  if (data.addEditMin !== undefined) ws.getRange(targetRow, 10).setValue(toNumber(ws.getRange(targetRow, 10).getValue()) + toNumber(data.addEditMin));
  else if (data.editMin !== undefined) ws.getRange(targetRow, 10).setValue(data.editMin === '' ? '' : toNumber(data.editMin));
  if (data.targetDate !== undefined) ws.getRange(targetRow, 11).setValue(String(data.targetDate));
  if (data.transferred !== undefined) ws.getRange(targetRow, 12).setValue(Boolean(data.transferred));
  if (data.notes !== undefined) ws.getRange(targetRow, 13).setValue(String(data.notes));
  return { row: targetRow, updated: true };
}

function deletePipelineItem(data) {
  const ss = getSpreadsheet();
  const ws = findSheetByName(ss, SHEET_PIPELINE);
  const targetRow = toNumber(data.row);
  if (!ws || targetRow < 7) throw new Error('ردیف نامعتبر برای حذف.');
  ws.getRange(targetRow, 3, 1, 4).clearContent();
  ws.getRange(targetRow, 7).setValue(false);
  ws.getRange(targetRow, 9, 1, 3).clearContent();
  ws.getRange(targetRow, 12).setValue(false);
  ws.getRange(targetRow, 13).clearContent();
  return { row: targetRow, deleted: true };
}

// ==================== تقویم ماهانه + ساخت خودکار تب ماه جدید ====================
function createMonthSheet(data) {
  const ss = getSpreadsheet();
  const monthName = String(data.monthName || '').trim();
  const mIdx = PERSIAN_MONTHS.indexOf(monthName);
  if (mIdx === -1) throw new Error('نام ماه شمسی معتبر نیست: ' + monthName);
  if (findSheetByName(ss, monthName)) throw new Error('تب ماه «' + monthName + '» از قبل وجود دارد.');

  const jy = toNumber(data.year) || 1405;
  const jm = mIdx + 1;
  const numDays = daysInJalaliMonth(jy, jm);

  const ws = ss.insertSheet(monthName);
  ws.setRightToLeft(true);

  // ردیف ۱ و ۲: خلاصه ماهانه با فرمول‌های استاندارد
  ws.getRange('A1:B1').merge().setValue('پست‌های منتشر شده');
  ws.getRange('C1:D1').merge().setValue('تست‌های ترایال');
  ws.getRange('E1:F1').merge().setValue('در انتظار / آماده');
  ws.getRange('G1').setValue('مجموع زمان ضبط (دقیقه)');
  ws.getRange('H1').setValue('مجموع زمان تدوین (دقیقه)');
  ws.getRange('I1:J1').merge().setValue('کل زمان تولید ماه (دقیقه)');

  ws.getRange('A2:B2').merge().setFormula('=COUNTIF(F5:F65, "منتشر شده")');
  ws.getRange('C2:D2').merge().setFormula('=COUNTIF(F5:F65, "*ترایال*")');
  ws.getRange('E2:F2').merge().setFormula('=COUNTIF(F5:F65, "منتشر نشده") + COUNTIF(F5:F65, "آماده انتشار")');
  ws.getRange('G2').setFormula('=SUM(G5:G65)');
  ws.getRange('H2').setFormula('=SUM(H5:H65)');
  ws.getRange('I2:J2').merge().setFormula('=SUM(I5:I65)');

  // ردیف ۴: هدر ستون‌ها
  ws.getRange(4, 1, 1, 10).setValues([[
    'روز هفته', 'تاریخ انتشار', 'تاریخ تولید', 'عنوان / ایده محتوا', 'فرمت', 'وضعیت',
    'زمان ضبط (دقیقه)', 'زمان تدوین (دقیقه)', 'زمان صرف شده کل (دقیقه)', 'توضیحات و تحلیل'
  ]]).setFontWeight('bold');

  // ساخت روزها با تفکیک هفته‌ها
  let curRow = 5;
  let weekNum = 0;
  for (let d = 1; d <= numDays; d++) {
    const gDate = jalaliToGregorian(jy, jm, d);
    const dow = gDate.getUTCDay(); // 0=Sun .. 6=Sat
    const weekday = PERSIAN_WEEKDAYS[dow];
    if (d === 1 || dow === 6) {
      const ord = WEEK_ORDINALS[weekNum] || toFaDigits(weekNum + 1);
      weekNum++;
      ws.getRange(curRow, 1, 1, 10).merge().setValue(`هفته ${ord} (${weekday} ${toFaDigits(d)} ${monthName} ${toFaDigits(jy)})`).setFontWeight('bold');
      curRow++;
    }
    const faDate = toFaDigits(`${jy}/${String(jm).padStart(2, '0')}/${String(d).padStart(2, '0')}`);
    ws.getRange(curRow, 1, 1, 2).setValues([[weekday, faDate]]);
    ws.getRange(curRow, 9).setFormula(`=IF(COUNT(G${curRow}, H${curRow})>0, SUM(G${curRow}, H${curRow}), IF(ISBLANK(B${curRow}), "", "-"))`);
    curRow++;
  }

  return { month: monthName, year: jy, days: numDays, created: true };
}

function scheduleToCalendar(data) {
  const ss = getSpreadsheet();
  const normDate = normalizeJalaliDate(data.targetDate || '');
  if (!normDate) throw new Error('تاریخ انتشار معتبر نیست.');
  const monthName = data.monthName || getMonthNameFromDate(normDate);
  if (!monthName) throw new Error('نام ماه از تاریخ قابل تشخیص نیست: ' + normDate);

  const ws = findSheetByName(ss, monthName);
  if (!ws) throw new Error('تب ماه «' + monthName + '» در شیت وجود ندارد.');

  const maxRow = Math.min(ws.getLastRow(), 150);
  const colAB = ws.getRange(5, 1, Math.max(1, maxRow - 4), 4).getValues();
  let matchRow = -1, matchHasTitle = false;

  for (let i = 0; i < colAB.length; i++) {
    const a = String(colAB[i][0] || '').trim(), b = String(colAB[i][1] || '').trim(), d = String(colAB[i][3] || '').trim();
    if (a.indexOf('🗓') === 0 || (a.indexOf('هفته') !== -1 && !b)) continue;
    if (normalizeJalaliDate(b) === normDate) {
      matchRow = i + 5;
      if (!d) { matchHasTitle = false; break; }
      else matchHasTitle = true;
    }
  }

  let writeRow = matchRow;
  if (matchRow === -1) {
    writeRow = maxRow + 1;
    ws.getRange(writeRow, 1).setValue(data.weekday || '');
    ws.getRange(writeRow, 2).setValue(toFaDigits(normDate));
    ws.getRange(writeRow, 9).setFormula(`=IF(COUNT(G${writeRow}, H${writeRow})>0, SUM(G${writeRow}, H${writeRow}), IF(ISBLANK(B${writeRow}), "", "-"))`);
  } else if (matchHasTitle) {
    ws.insertRowAfter(matchRow);
    writeRow = matchRow + 1;
    ws.getRange(matchRow, 1, 1, 10).copyTo(ws.getRange(writeRow, 1, 1, 10), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    ws.getRange(writeRow, 1).setValue(ws.getRange(matchRow, 1).getValue());
    ws.getRange(writeRow, 2).setValue(ws.getRange(matchRow, 2).getValue());
    ws.getRange(writeRow, 9).setFormula(`=IF(COUNT(G${writeRow}, H${writeRow})>0, SUM(G${writeRow}, H${writeRow}), IF(ISBLANK(B${writeRow}), "", "-"))`);
  }

  if (data.produceDate !== undefined) ws.getRange(writeRow, 3).setValue(data.produceDate || '');
  ws.getRange(writeRow, 4).setValue(String(data.title || '').trim());
  ws.getRange(writeRow, 5).setValue(data.format || 'ریل');
  ws.getRange(writeRow, 6).setValue(data.status || 'آماده انتشار');
  if (data.recordMin !== undefined && data.recordMin !== '') ws.getRange(writeRow, 7).setValue(toNumber(data.recordMin));
  if (data.editMin !== undefined && data.editMin !== '') ws.getRange(writeRow, 8).setValue(toNumber(data.editMin));
  if (data.notes !== undefined) ws.getRange(writeRow, 10).setValue(data.notes || '');

  if (data.pipelineRow && toNumber(data.pipelineRow) >= 7) {
    const pWs = findSheetByName(ss, SHEET_PIPELINE);
    if (pWs) {
      pWs.getRange(toNumber(data.pipelineRow), 11).setValue(toFaDigits(normDate));
      pWs.getRange(toNumber(data.pipelineRow), 12).setValue(true);
    }
  }
  return { month: monthName, row: writeRow, date: toFaDigits(normDate) };
}

function updateCalendarRow(data) {
  const ss = getSpreadsheet();
  const ws = findSheetByName(ss, data.monthName);
  const r = toNumber(data.row);
  if (!ws || r < 5) throw new Error('تب ماه یا شماره ردیف نامعتبر است.');
  const colA = String(ws.getRange(r, 1).getValue() || '').trim(), colB = String(ws.getRange(r, 2).getValue() || '').trim();
  if (colA.indexOf('🗓') === 0 || (colA.indexOf('هفته') !== -1 && !colB)) throw new Error('امکان ویرایش ردیف هدر هفته وجود ندارد.');

  if (data.produceDate !== undefined) ws.getRange(r, 3).setValue(data.produceDate);
  if (data.title !== undefined) ws.getRange(r, 4).setValue(data.title);
  if (data.format !== undefined) ws.getRange(r, 5).setValue(data.format);
  if (data.status !== undefined) ws.getRange(r, 6).setValue(data.status);
  if (data.recordMin !== undefined) ws.getRange(r, 7).setValue(data.recordMin === '' ? '' : toNumber(data.recordMin));
  if (data.editMin !== undefined) ws.getRange(r, 8).setValue(data.editMin === '' ? '' : toNumber(data.editMin));
  if (data.notes !== undefined) ws.getRange(r, 10).setValue(data.notes);
  return { month: data.monthName, row: r, updated: true };
}

function updateCalendarRowByDate(data) {
  const ss = getSpreadsheet();
  const normDate = normalizeJalaliDate(data.targetDate || '');
  const monthName = data.monthName || getMonthNameFromDate(normDate);
  if (!monthName) throw new Error('ماه معتبر نیست.');
  const ws = findSheetByName(ss, monthName);
  if (!ws) throw new Error('تب ماه «' + monthName + '» یافت نشد.');

  const maxRow = Math.min(ws.getLastRow(), 150);
  const colAB = ws.getRange(5, 1, Math.max(1, maxRow - 4), 4).getValues();
  let targetRow = -1;
  for (let i = 0; i < colAB.length; i++) {
    const a = String(colAB[i][0] || '').trim(), b = String(colAB[i][1] || '').trim();
    if (a.indexOf('🗓') === 0 || (a.indexOf('هفته') !== -1 && !b)) continue;
    if (normalizeJalaliDate(b) === normDate) { targetRow = i + 5; break; }
  }
  if (targetRow === -1) throw new Error('ردیفی برای تاریخ ' + normDate + ' پیدا نشد.');
  return updateCalendarRow({ monthName, row: targetRow, status: data.status, title: data.title, notes: data.notes });
}

// ==================== تحلیل محتوا ====================
function upsertAnalyticsRow(data, allowUpdate) {
  const ss = getSpreadsheet();
  const ws = findSheetByName(ss, SHEET_ANALYTICS);
  if (!ws) throw new Error('تب تحلیل محتوا یافت نشد.');
  const topic = String(data.topic || '').trim();
  if (!topic) throw new Error('موضوع پست الزامی است.');

  const lastRow = Math.max(ws.getLastRow(), 2);
  let targetRow = toNumber(data.row);
  if (allowUpdate && targetRow < 3 && lastRow >= 3) {
    const normTopic = normalizeText(topic);
    const colE = ws.getRange(3, 5, lastRow - 2, 1).getValues();
    for (let i = 0; i < colE.length; i++) {
      const t = normalizeText(colE[i][0]);
      if (t && (t === normTopic || t.indexOf(normTopic) !== -1 || normTopic.indexOf(t) !== -1)) { targetRow = i + 3; break; }
    }
  }

  let isNew = false;
  if (targetRow < 3) {
    isNew = true; targetRow = lastRow + 1;
    const prevId = lastRow >= 3 ? toNumber(ws.getRange(lastRow, 1).getValue()) : 0;
    ws.getRange(targetRow, 1).setValue(prevId + 1);
    if (lastRow >= 3) ws.getRange(lastRow, 1, 1, 28).copyTo(ws.getRange(targetRow, 1, 1, 28), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    const r = targetRow;
    ws.getRange(r, 15).setFormula(`=IFERROR(IF(AND(ISNUMBER(N${r}), ISNUMBER(F${r}), F${r}>0), N${r}/F${r}, ""), "")`);
    ws.getRange(r, 21).setFormula(`=IFERROR(IF(AND(ISNUMBER(L${r}), L${r}>0), SUM(P${r}:S${r})/L${r}, ""), "")`);
    ws.getRange(r, 22).setFormula(`=IFERROR(IF(AND(ISNUMBER(L${r}), L${r}>0, ISNUMBER(T${r})), T${r}/L${r}, ""), "")`);
    ws.getRange(r, 23).setFormula(`=IFERROR(IF(AND(ISNUMBER(L${r}), L${r}>0), ((R${r}*3)+(S${r}*2)+Q${r})/L${r}, ""), "")`);
    ws.getRange(r, 26).setFormula(`=IFERROR(T${r}/Y${r}, 0)`);
  }

  const setIf = (col, val, isNum) => { if (val !== undefined && val !== null && val !== '') ws.getRange(targetRow, col).setValue(isNum ? toNumber(val) : val); };
  setIf(2, data.weekday, false);
  setIf(3, data.date ? toFaDigits(normalizeJalaliDate(data.date)) : undefined, false);
  setIf(4, data.format || (isNew ? 'ریلز' : undefined), false);
  setIf(5, topic, false);
  setIf(6, data.duration, true);
  setIf(7, data.hook, false);
  setIf(8, data.summary, false);
  setIf(9, data.cta, false);
  setIf(10, data.pillar, false);
  setIf(11, data.ctaType, false);
  setIf(12, data.views, true);
  setIf(13, data.reach, true);
  setIf(14, data.avgWatch, true);
  setIf(16, data.likes, true);
  setIf(17, data.comments, true);
  setIf(18, data.shares, true);
  setIf(19, data.saves, true);
  setIf(20, data.followers, true);
  if (data.nonFollowerPct !== undefined && data.nonFollowerPct !== '') {
    let nf = toNumber(data.nonFollowerPct);
    if (nf > 1) nf = nf / 100;
    ws.getRange(targetRow, 24).setValue(nf);
  }
  setIf(25, data.profileVisits, true);
  setIf(27, data.reposts, true);
  setIf(28, data.notes, false);
  return { row: targetRow, isNew: isNew, topic: topic };
}
