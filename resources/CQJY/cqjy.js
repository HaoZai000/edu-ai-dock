// 重庆交通职业学院（jwpt.cqjy.edu.cn 强智教务）课表适配脚本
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

  const LIST_URL = '/jsxsd/xskb/xskb_list.do';
  const clean = (s) => String(s == null ? '' : s).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  const toDoc = (h) => new DOMParser().parseFromString(h, 'text/html');
  const getHtml = async (url, opts) => {
    const r = await fetch(url, Object.assign({ credentials: 'include' }, opts || {}));
    if (!r.ok) throw new Error('请求失败 HTTP ' + r.status + '：' + url);
    return await r.text();
  };

  try {
    // 1. 读取页面学期选项与节次模式
    const firstHtml = await getHtml(LIST_URL);
    const d0 = toDoc(firstHtml);
    const semSel = d0.querySelector('select#xnxq01id');
    if (!semSel) throw new Error('未找到“学年学期”下拉框，请先登录并打开教务的“学期理论课表”页面');
    const semList = Array.from(semSel.querySelectorAll('option'))
      .filter((o) => o.value)
      .map((o) => ({ value: o.value, label: clean(o.textContent) || o.value, selected: o.hasAttribute('selected') }));
    if (!semList.length) throw new Error('学期列表为空');
    let defIdx = semList.findIndex((o) => o.selected);
    if (defIdx < 0) defIdx = 0;

    const jcSel = d0.querySelector('select#kbjcmsid');
    const jcOpts = jcSel ? Array.from(jcSel.querySelectorAll('option')).filter((o) => o.value) : [];
    const jcVal = jcOpts.length ? (jcOpts.find((o) => o.hasAttribute('selected')) || jcOpts[0]).value : '';

    // 2. 选择学期
    const res = await bp.showSingleSelection('选择要导入的学期', JSON.stringify(semList.map((o) => o.label)), defIdx);
    if (res === null || res === undefined || res === -1) {
      toast('用户取消了导入');
      return;
    }
    let idx = defIdx;
    if (typeof res === 'number' && res >= 0 && res < semList.length) {
      idx = res;
    } else if (typeof res === 'string' && res.trim() !== '') {
      const s = res.trim();
      const f = semList.findIndex((o) => o.label === s || o.value === s);
      if (f >= 0) idx = f;
      else if (/^\d+$/.test(s) && Number(s) < semList.length) idx = Number(s);
    } else if (res && typeof res === 'object' && typeof res.index === 'number') {
      idx = res.index;
    }
    const semester = semList[idx].value;

    // 3. 取该学期完整课表（周次留空=全部周次）
    const body = new URLSearchParams();
    body.set('cj0701id', '');
    body.set('zc', '');
    body.set('demo', '');
    body.set('xnxq01id', semester);
    body.set('sfFD', '1');
    body.set('wkbkc', '1');
    if (jcVal) body.set('kbjcmsid', jcVal);
    const html = await getHtml(LIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body.toString()
    });
    const doc = toDoc(html);
    const tbl = doc.querySelector('#timetable');
    if (!tbl) throw new Error('未取到课表表格，可能登录态已失效，请重新登录教务后重试');

    const cur = doc.querySelector('select#xnxq01id option[selected]');
    if (cur && cur.value && cur.value !== semester) {
      throw new Error('学期切换未生效，接口返回的仍是 ' + cur.value);
    }

    // 4. 解析节次作息
    const toMin = (t) => { const p = t.split(':'); return Number(p[0]) * 60 + Number(p[1]); };
    const toStr = (v) => {
      const m = Math.round(v);
      return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    };
    const secTimes = {};
    const dayCells = [];
    for (const row of Array.from(tbl.querySelectorAll('tr'))) {
      const ths = Array.from(row.children).filter((c) => c.tagName === 'TH');
      const tds = Array.from(row.children).filter((c) => c.tagName === 'TD');
      if (tds.length !== 7 || ths.length !== 1) continue;
      const head = clean(ths[0].textContent);
      const secM = head.match(/\((\d+)\s*,\s*(\d+)\s*小节\)/);
      const timeM = head.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
      if (secM && timeM) {
        const s1 = Number(secM[1]);
        const s2 = Number(secM[2]);
        const a = toMin(timeM[1]);
        const b = toMin(timeM[2]);
        const n = s2 - s1 + 1;
        const step = (b - a) / n;
        for (let i = 0; i < n; i++) {
          secTimes[s1 + i] = { startTime: toStr(a + step * i), endTime: toStr(a + step * (i + 1)) };
        }
      }
      dayCells.push(tds);
    }
    if (!dayCells.length) throw new Error('课表表格结构异常，未解析到任何节次行');

    const secKeys = Object.keys(secTimes).map(Number).sort((x, y) => x - y);
    const maxSec = secKeys[secKeys.length - 1] || 0;
    let secsComplete = maxSec > 0;
    for (let s = 1; s <= maxSec; s++) if (!secTimes[s]) secsComplete = false;

    // 5. 解析单元格内课程
    const parseWeeks = (weekPart) => {
      let mode = 0;
      if (/单周/.test(weekPart)) mode = 1;
      else if (/双周/.test(weekPart)) mode = 2;
      const nums = weekPart.replace(/\([^)]*\)/g, '');
      const set = new Set();
      nums.split(/[,，]/).forEach((part) => {
        const p = part.trim();
        if (!p) return;
        const m = p.match(/^(\d+)\s*-\s*(\d+)$/);
        if (m) { for (let w = Number(m[1]); w <= Number(m[2]); w++) set.add(w); }
        else if (/^\d+$/.test(p)) set.add(Number(p));
      });
      let arr = Array.from(set).sort((x, y) => x - y);
      if (mode === 1) arr = arr.filter((w) => w % 2 === 1);
      if (mode === 2) arr = arr.filter((w) => w % 2 === 0);
      return arr;
    };

    const merged = new Map();
    dayCells.forEach((tds, dayIdx) => {
      const day = dayIdx + 1;
      tds.forEach((td) => {
        const cells = Array.from(td.querySelectorAll('div')).filter((d) =>
          d.classList && d.classList.contains('kbcontent') && /\[\s*\d+\s*(-\s*\d+)?\s*节\s*\]/.test(d.textContent)
        );
        const chunks = [];
        cells.map((d) => d.innerHTML).filter((h) => h && h.trim()).forEach((h) => {
          h.split(/-{4,}/).forEach((c) => { if (c && c.trim()) chunks.push(c); });
        });
        chunks.forEach((chunk) => {
          const box = document.createElement('div');
          box.innerHTML = chunk;
          const wkEl = box.querySelector("font[title='周次(节次)']");
          if (!wkEl) return;
          const wkText = clean(wkEl.textContent);
          const secM = wkText.match(/\[([^\]]+?)节\]/);
          if (!secM) return;
          let name = '';
          for (const nd of Array.from(box.childNodes)) {
            if (nd.nodeType === 3) { name += nd.nodeValue; continue; }
            if (nd.nodeName === 'BR') continue;
            break;
          }
          name = clean(name);
          const teacherEl = box.querySelector("font[title='教师']");
          const roomEl = box.querySelector("font[title='教室']");
          const teacher = clean(teacherEl ? teacherEl.textContent : '');
          const position = clean(roomEl ? roomEl.textContent : '');
          const weeks = parseWeeks(wkText.replace(/\[[^\]]*\]/, ''));
          const secNums = secM[1].split('-').map((v) => Number(clean(v))).filter((v) => !isNaN(v));
          if (!name || !weeks.length || !secNums.length) return;
          const startSection = secNums[0];
          const endSection = secNums[secNums.length - 1];
          const key = [name, day, startSection, endSection, position, teacher].join('|');
          if (merged.has(key)) {
            const item = merged.get(key);
            item.weeks = Array.from(new Set(item.weeks.concat(weeks))).sort((a, b) => a - b);
          } else {
            merged.set(key, { name, teacher, position, day, weeks: weeks.slice(), startSection, endSection });
          }
        });
      });
    });

    const courses = Array.from(merged.values()).sort((a, b) =>
      a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name)
    );
    if (!courses.length) throw new Error('该学期(' + semester + ')未解析到任何有排课的课程');

    // 6. 课程 → 配置 → 作息 → notifyTaskCompletion
    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    if (semester === '2026-2027-1' && typeof bp.saveCourseConfig === 'function') {
      try {
        await bp.saveCourseConfig(JSON.stringify({
          semesterStartDate: '2026-08-31',
          semesterTotalWeeks: 22
        }));
      } catch (_) {}
    }

    if (secsComplete && typeof bp.savePresetTimeSlots === 'function') {
      const slots = [];
      for (let s = 1; s <= maxSec; s++) {
        slots.push({ number: s, startTime: secTimes[s].startTime, endTime: secTimes[s].endTime });
      }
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
