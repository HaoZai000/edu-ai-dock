// 武汉工程科技学院（jw.wuhues.com 强智教务）课表适配脚本
(async () => {
  const bridge = window.shiguangBridgePromise;
  const ui = window.shiguangBridge;
  if (!bridge || typeof bridge.saveImportedCourses !== 'function') {
    throw new Error('拾光桥未就绪，请重试');
  }

  const toast = (msg) => {
    if (ui && typeof ui.showToast === 'function') {
      try { ui.showToast(msg); } catch (_) {}
    }
  };

  try {
    // 1. 推导教务根路径（强智 jsxsd），不写死主机
    let base = '';
    const anchor = Array.from(document.querySelectorAll('a[href], iframe[src]'))
      .map((e) => e.getAttribute('href') || e.getAttribute('src') || '')
      .find((h) => /\/xskb\/xskb_list\.do/.test(h));
    if (anchor) base = anchor.split('/xskb/')[0];
    if (!base) {
      const m = location.pathname.match(/^(.*?_jsxsd)\//);
      if (m) base = m[1];
    }
    if (!base) throw new Error('未能定位教务根路径，请先打开“学期理论课表”页面');
    const listUrl = base + '/xskb/xskb_list.do';

    // 2. 读取网页上的学年学期选项
    const pageRes = await fetch(listUrl, { credentials: 'same-origin' });
    const pageHtml = await pageRes.text();
    if (!pageHtml || (/loginForm1|name="useraccount"[\s\S]{0,400}Logon\.do/.test(pageHtml) && !/xnxq01id/.test(pageHtml))) {
      throw new Error('登录态可能已失效，请重新登录教务系统后再试');
    }
    const selMatch = pageHtml.match(/<select[^>]*id="xnxq01id"[\s\S]*?<\/select>/i);
    if (!selMatch) throw new Error('页面中未找到学年学期下拉框');
    const options = [];
    let defIdx = 0;
    const optRe = /<option[^>]*value="([^"]*)"[^>]*>([\s\S]*?)<\/option>/gi;
    let om;
    while ((om = optRe.exec(selMatch[0])) !== null) {
      const val = om[1].trim();
      if (!val) continue;
      if (/selected/i.test(om[0])) defIdx = options.length;
      options.push(val);
    }
    if (!options.length) throw new Error('学年学期选项为空');

    // 3. 选择学期
    const picked = await bridge.showSingleSelection('选择要导入的学年学期', JSON.stringify(options), defIdx);
    if (picked === null || picked === undefined || picked === -1) {
      toast('用户取消了导入');
      return;
    }
    let term = options[defIdx];
    if (typeof picked === 'number' && options[picked]) term = options[picked];
    else if (options.indexOf(String(picked)) >= 0) term = String(picked);
    else {
      const idx = options.findIndex((o) => String(picked).indexOf(o) >= 0);
      if (idx >= 0) term = options[idx];
    }

    // 4. 取整学期课表（zc 为空=全部周，sfFD=1=含明细）
    const body = 'xnxq01id=' + encodeURIComponent(term) + '&zc=&demo=all&sfFD=1';
    const res = await fetch(listUrl, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body
    });
    const html = await res.text();
    if (!/id="kbtable"/.test(html)) throw new Error('课表接口返回异常（可能登录态失效或该学期无课表）');

    // 5. 解析真实 HTML 网格
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.querySelector('#kbtable');
    if (!table) throw new Error('未解析到课表表格');

    const parseWeeks = (s, mode) => {
      const set = new Set();
      String(s).split(',').forEach((part) => {
        part = part.trim();
        if (!part) return;
        const r = part.match(/^(\d+)\s*-\s*(\d+)$/);
        if (r) {
          for (let i = +r[1]; i <= +r[2] && i <= 60; i++) set.add(i);
        } else if (/^\d+$/.test(part)) {
          set.add(+part);
        }
      });
      let arr = Array.from(set);
      if (mode === '单周') arr = arr.filter((w) => w % 2 === 1);
      if (mode === '双周') arr = arr.filter((w) => w % 2 === 0);
      return arr.sort((a, b) => a - b);
    };

    const merged = new Map();
    for (const row of Array.from(table.rows)) {
      const head = row.cells[0] ? row.cells[0].textContent.replace(/\s/g, '') : '';
      if (!/^\d+$/.test(head)) continue;
      for (let c = 1; c < row.cells.length && c <= 7; c++) {
        const day = c;
        const divs = row.cells[c].querySelectorAll('div.kbcontent');
        for (const div of divs) {
          const chunks = div.innerHTML.split(/-{3,}/);
          for (const chunk of chunks) {
            if (!chunk || !chunk.trim()) continue;
            const wrap = document.createElement('div');
            wrap.innerHTML = chunk;
            const text = wrap.textContent.replace(/\s+/g, ' ').trim();
            if (!text) continue;
            const mm = text.match(/([0-9,\-]+)\s*\((全部|单周|双周)\)\s*\[([0-9\-]+)节\]/);
            if (!mm) continue;
            const weeks = parseWeeks(mm[1], mm[2]);
            if (!weeks.length) continue;
            const secs = mm[3].split('-').map((n) => parseInt(n, 10)).filter((n) => !isNaN(n));
            if (!secs.length) continue;
            const startSection = Math.min(...secs);
            const endSection = Math.max(...secs);
            let nameRaw = '';
            for (const node of wrap.childNodes) {
              if (node.nodeType === 3) nameRaw += node.nodeValue;
              else break;
            }
            let name = nameRaw.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
            if (!name) {
              name = text.split('[')[0].replace(/[0-9,\-]+\s*\((全部|单周|双周)\)[\s\S]*$/, '').trim();
            }
            if (!name) continue;
            const tFont = wrap.querySelector('font[title="老师"]');
            const pFont = wrap.querySelector('font[title="上课地点"]');
            const teacher = tFont ? tFont.textContent.trim() : '';
            const position = pFont ? pFont.textContent.trim() : '';
            const key = [name, teacher, position, day, startSection, endSection].join('|');
            if (merged.has(key)) {
              const cur = merged.get(key);
              cur.weeks = Array.from(new Set(cur.weeks.concat(weeks))).sort((a, b) => a - b);
            } else {
              merged.set(key, { name, teacher, position, day, weeks, startSection, endSection });
            }
          }
        }
      }
    }

    const courses = Array.from(merged.values());
    if (!courses.length) throw new Error('未解析出任何课程，请确认该学期已发布课表');
    courses.sort((a, b) => a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name));

    const saved = await bridge.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    toast('已导入 ' + courses.length + ' 条课程');
    if (ui && typeof ui.notifyTaskCompletion === 'function') ui.notifyTaskCompletion();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (typeof bridge.showAlert === 'function') {
      try { await bridge.showAlert('导入失败', msg, '知道了'); } catch (_) {}
    }
    toast('导入失败：' + msg);
  }
})();
