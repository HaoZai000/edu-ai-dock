// 中南林业科技大学（webvpn.csuft.edu.cn / jsxsd 强智教务）课表适配脚本
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') {
    throw new Error('拾光桥未就绪，请重试');
  }

  const toast = (msg) => {
    if (bd && typeof bd.showToast === 'function') {
      try { bd.showToast(msg); } catch (_) {}
    }
  };

  const padTime = (t) => {
    const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    return m ? m[1].padStart(2, '0') + ':' + m[2] : '';
  };

  const BASE = '/jsxsd';
  const xsfl = '讲课学时,实践学时,讲座学时,实验学时,上机学时,课内实践学时,课程实践学时,';
  const qs = (o) => Object.keys(o).map((k) => k + '=' + encodeURIComponent(o[k])).join('&');
  const baseParams = {
    viweType: '0',
    showallprint: '0',
    showkchprint: '0',
    showkink: '0',
    showfzmprint: '0',
    baseUrl: BASE,
    xsflMapListJsonStr: xsfl,
    zc: ''
  };

  try {
    const firstResp = await fetch(BASE + '/xskb/xskb_list.do?' + qs(baseParams), { credentials: 'include' });
    const firstHtml = await firstResp.text();
    const firstDoc = new DOMParser().parseFromString(firstHtml, 'text/html');

    const semSel = firstDoc.querySelector('#xnxq01id');
    if (!semSel) throw new Error('未找到「学年学期」下拉框，请确认已登录并进入教务系统的学期理论课表页面');
    const semOpts = [...semSel.querySelectorAll('option')]
      .map((o) => ({ value: (o.getAttribute('value') || '').trim(), label: o.textContent.replace(/\s+/g, ' ').trim(), selected: o.hasAttribute('selected') }))
      .filter((o) => o.value);
    if (!semOpts.length) throw new Error('教务系统未返回任何学年学期选项');

    let defIdx = semOpts.findIndex((o) => o.selected);
    if (defIdx < 0) defIdx = 0;

    let picked = defIdx;
    if (typeof bp.showSingleSelection === 'function') {
      const r = await bp.showSingleSelection('选择要导入的学期', JSON.stringify(semOpts.map((o) => o.label)), defIdx);
      if (r === null || r === undefined || r === -1) {
        toast('用户取消了导入');
        return;
      }
      const n = Number(r);
      if (Number.isFinite(n) && n >= 0 && n < semOpts.length) picked = Math.floor(n);
    }
    const sem = semOpts[picked];

    const jcmsOpts = [...firstDoc.querySelectorAll('#kbjcmsid option')]
      .map((o) => (o.getAttribute('value') || '').trim())
      .filter(Boolean);

    const params = Object.assign({}, baseParams, { xnxq01id: sem.value });
    if (jcmsOpts.length) params.kbjcmsid = jcmsOpts[0];
    const html = await (await fetch(BASE + '/xskb/xskb_list.do?' + qs(params), { credentials: 'include' })).text();
    if (/请先登录|login_slogin|notSession/i.test(html) && !/qz-weeklyTable/.test(html)) {
      throw new Error('课表请求未返回有效数据（登录态可能已失效），请刷新页面后重试');
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');

    let totalWeeks = 0;
    try {
      const wj = await (await fetch(BASE + '/xskb/jxzlzc_xnxq_ajax?&xnxq01id=' + encodeURIComponent(sem.value), { credentials: 'include' })).text();
      const arr = JSON.parse(wj);
      if (Array.isArray(arr) && arr[0] && +arr[0].jszc) totalWeeks = +arr[0].jszc;
    } catch (_) {}

    const rows = [...doc.querySelectorAll('tbody.qz-weeklyTable-thbody > tr')];
    if (!rows.length) throw new Error('该学期课表表格为空（' + sem.label + '），可能尚未排课');

    const rowLabels = rows.map((tr) => {
      const td = tr.querySelector('td[name="timeTd"]');
      const text = td ? td.textContent.replace(/\s+/g, ' ').trim() : '';
      const sec = text.match(/第\s*(\d+)\s*[，,、]\s*(\d+)\s*节/);
      const tm = text.match(/(\d{1,2}:\d{2})\s*[~～\-]\s*(\d{1,2}:\d{2})/);
      return {
        startSec: sec ? +sec[1] : null,
        endSec: sec ? +sec[2] : null,
        start: tm ? padTime(tm[1]) : '',
        end: tm ? padTime(tm[2]) : ''
      };
    });

    const parseWeeks = (t) => {
      const set = new Set();
      if (!t) return [];
      const head = t.split(/周/)[0] || '';
      const oddOnly = /单周/.test(t);
      const evenOnly = /双周/.test(t);
      const re = /(\d+)(?:\s*[~～\-]\s*(\d+))?/g;
      let m;
      while ((m = re.exec(head))) {
        const a = +m[1];
        const b = m[2] ? +m[2] : a;
        for (let w = a; w <= b && w <= 60; w++) {
          if (oddOnly && w % 2 === 0) continue;
          if (evenOnly && w % 2 === 1) continue;
          set.add(w);
        }
      }
      return [...set].sort((x, y) => x - y);
    };

    const covered = rows.map(() => new Set());
    const raw = [];
    rows.forEach((tr, r) => {
      let col = 0;
      [...tr.querySelectorAll('td[name="kbDataTd"]')].forEach((td) => {
        while (covered[r] && covered[r].has(col)) col++;
        const rs = parseInt(td.getAttribute('rowspan') || '1', 10) || 1;
        for (let k = 0; k < rs; k++) {
          if (covered[r + k]) covered[r + k].add(col);
        }
        const day = col + 1;
        [...td.querySelectorAll('li.courselists-item')].forEach((li) => {
          const titleEl = li.querySelector('.qz-hasCourse-title');
          const abEl = li.querySelector('.qz-hasCourse-abbrinfo');
          const name = titleEl ? titleEl.textContent.replace(/\s+/g, ' ').trim() : '';
          const abbr = abEl ? abEl.textContent.replace(/\s+/g, ' ').trim() : '';
          const teacher = ((abbr.match(/老师[:：]([^;；]*)/) || [, ''])[1] || '').trim();
          const timeTxt = ((abbr.match(/时间[:：]([^;；]*)/) || [, ''])[1] || '').trim();
          const place = ((abbr.match(/地点[:：]([^;；]*)/) || [, ''])[1] || '').trim()
            .replace(/^\(\s*\)$/, '').replace(/^（\s*）$/, '').replace(/\s+/g, ' ').trim();
          const weeks = parseWeeks(timeTxt);

          let startSection = r * 2 + 1;
          let endSection = (r + rs - 1) * 2 + 2;
          const secTxt = timeTxt.match(/\[([^\]]*)\]|【([^】]*)】/);
          if (secTxt) {
            const inner = secTxt[1] !== undefined ? secTxt[1] : secTxt[2];
            const mm = inner.match(/(\d+)\s*[~～\-]\s*(\d+)/) || inner.match(/(\d+)/);
            if (mm) {
              const a = +mm[1];
              const b = mm[2] ? +mm[2] : a;
              if (a >= 1 && b >= a && b <= 24) { startSection = a; endSection = b; }
            }
          }
          if (!name || !weeks.length || !(day >= 1 && day <= 7)) return;
          raw.push({ name, teacher, position: place, day, weeks, startSection, endSection });
        });
        col++;
      });
    });

    if (!raw.length) throw new Error('未从「' + sem.label + '」课表中解析到任何课程记录');

    const map = new Map();
    raw.forEach((c) => {
      const key = [c.name, c.day, c.startSection, c.endSection, c.teacher, c.position].join('|');
      if (!map.has(key)) {
        map.set(key, {
          name: c.name, teacher: c.teacher, position: c.position,
          day: c.day, startSection: c.startSection, endSection: c.endSection,
          weeks: new Set(c.weeks)
        });
      } else {
        c.weeks.forEach((w) => map.get(key).weeks.add(w));
      }
    });
    const courses = [...map.values()].map((c) => ({
      name: c.name,
      teacher: c.teacher || '',
      position: c.position || '',
      day: c.day,
      weeks: [...c.weeks].sort((a, b) => a - b),
      startSection: c.startSection,
      endSection: c.endSection
    })).sort((a, b) => a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name, 'zh'));

    const toMin = (t) => { const p = t.split(':'); return (+p[0]) * 60 + (+p[1]); };
    const toHHMM = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    const blocks = rowLabels.filter((l) => l.startSec && l.endSec && l.start && l.end);
    const slotBySection = new Map();
    blocks.forEach((b) => {
      if (b.endSec === b.startSec + 1) {
        const midEnd = toMin(b.start) + 45;
        const secondStart = midEnd + 10;
        if (secondStart < toMin(b.end)) {
          slotBySection.set(b.startSec, { start: b.start, end: toHHMM(midEnd) });
          slotBySection.set(b.endSec, { start: toHHMM(secondStart), end: b.end });
          return;
        }
      }
      for (let s = b.startSec; s <= b.endSec; s++) {
        slotBySection.set(s, { start: b.start, end: b.end });
      }
    });
    const maxSection = Math.max(...courses.map((c) => c.endSection), ...blocks.map((b) => b.endSec), 10);
    const slots = [];
    for (let s = 1; s <= maxSection; s++) {
      const v = slotBySection.get(s);
      if (v) slots.push({ number: s, startTime: v.start, endTime: v.end });
    }

    const maxWeek = Math.max(...courses.map((c) => Math.max(...c.weeks)));
    const total = Math.min(60, Math.max(totalWeeks || 0, maxWeek));

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    if (total >= 1 && typeof bp.saveCourseConfig === 'function') {
      try {
        await bp.saveCourseConfig(JSON.stringify({ semesterTotalWeeks: total }));
      } catch (_) {}
    }
    if (slots.length && typeof bp.savePresetTimeSlots === 'function') {
      try { await bp.savePresetTimeSlots(JSON.stringify(slots)); } catch (_) {}
    }

    toast('已导入 ' + courses.length + ' 条课程');
    if (bd && typeof bd.notifyTaskCompletion === 'function') bd.notifyTaskCompletion();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (typeof bp.showAlert === 'function') {
      try { await bp.showAlert('导入失败', msg, '知道了'); } catch (_) {}
    }
    toast('导入失败：' + msg);
  }
})();
