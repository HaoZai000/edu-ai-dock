// 四川机电职业技术学院（正方新一代教务）课表适配脚本
// 维护者：小漫君 (xiaomanjun233)
//
// 依据《川机电院发〔2026〕7号》（2026年3月16日起执行）：
// - 1-2 节全校统一 08:20-09:55（08:20-09:00, 09:15-09:55）
// - 3-4 节分教学区域错峰：
//   * 马家田校区一教、二教、实训大楼、工训中心及金江校区：10:10-11:45（10:10-10:50, 11:05-11:45）
//   * 马家田校区第三教学楼（三教）、公共实训基地：10:20-11:55（10:20-11:00, 11:15-11:55）
// - 5-14 节全校统一作息。
// 教务节次接口仅返回单套作息（通常为 10:10-11:45），对同校不同教学楼需按场地附加单课真实起止与逐节时间。

(async function () {
    const bp = window.shiguangBridgePromise;
    const bd = window.shiguangBridge;
    if (!bp || typeof bp.saveImportedCourses !== "function") {
        throw new Error("拾光桥未就绪，请重试");
    }

    const GNMKDMS = ["N2151", "N253508"];
    const JWGLXT_HOSTS = ["http://192.168.73.166"];

    // 川机电院发〔2026〕7号 第 3-4 节分教学区作息
    const STANDARD_P34 = {
        3: { number: 3, startTime: "10:10", endTime: "10:50" },
        4: { number: 4, startTime: "11:05", endTime: "11:45" }
    };
    const STAGGERED_P34 = {
        3: { number: 3, startTime: "10:20", endTime: "11:00" },
        4: { number: 4, startTime: "11:15", endTime: "11:55" }
    };
    const KNOWN_OUTER_SLOTS = {
        1: { number: 1, startTime: "08:20", endTime: "09:00" },
        2: { number: 2, startTime: "09:15", endTime: "09:55" },
        7: { number: 7, startTime: "14:40", endTime: "15:20" },
        8: { number: 8, startTime: "15:35", endTime: "16:15" }
    };

    function toast(msg) {
        try {
            if (bd && typeof bd.showToast === "function") bd.showToast(msg);
        } catch (_) {}
    }

    function candidateApiBases() {
        const prefixMatch = window.location.pathname.match(/^\/http\/[0-9a-f]+/i);
        const webvpnPrefix = prefixMatch ? prefixMatch[0] : "";
        const bases = [window.location.origin + webvpnPrefix];
        JWGLXT_HOSTS.forEach(function (host) {
            if (bases.indexOf(host) === -1) bases.push(host);
        });
        return bases;
    }

    function buildApiUrl(base, modulePath, gnmkdm) {
        const gnmkdmQuery = gnmkdm ? "?gnmkdm=" + gnmkdm : "";
        return base + "/jwglxt" + modulePath + gnmkdmQuery;
    }

    function candidateRequests(modulePath) {
        const requests = [];
        candidateApiBases().forEach(function (base) {
            GNMKDMS.forEach(function (gnmkdm) {
                requests.push({ base: base, gnmkdm: gnmkdm, url: buildApiUrl(base, modulePath, gnmkdm) });
            });
        });
        return requests;
    }

    function normalizeClock(raw) {
        const match = /^(\d{1,2}):(\d{2})/.exec(String(raw || "").trim());
        if (!match) return "";
        const hour = Number(match[1]);
        const minute = Number(match[2]);
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return "";
        return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
    }

    function parseWeeks(weekStr) {
        if (!weekStr) return [];
        const normalized = String(weekStr)
            .replace(/\s+/g, "")
            .replace(/（/g, "(")
            .replace(/）/g, ")");
        const weekSets = normalized.split(/[,，、]/);
        const weeks = [];

        for (const set of weekSets) {
            if (!set) continue;
            const match = /^(?:第)?(\d+)(?:[-–—至](\d+))?周?(?:\(([单双])周?\))?$/.exec(set);
            if (!match) continue;
            const start = Number(match[1]);
            const end = Number(match[2] != null ? match[2] : match[1]);
            if (!(start >= 1 && end >= start && end <= 60)) continue;
            const parity = match[3] || "";
            for (let w = start; w <= end; w++) {
                if (parity === "单" && w % 2 === 0) continue;
                if (parity === "双" && w % 2 !== 0) continue;
                weeks.push(w);
            }
        }
        return [...new Set(weeks)].sort((a, b) => a - b);
    }

    function isStaggeredArea(rawCourse) {
        const campusText = String(rawCourse.xqmc || rawCourse.xqh_mc || "").trim();
        const locationText = [rawCourse.cdmc, rawCourse.lh]
            .map((v) => String(v || "").trim())
            .filter(Boolean)
            .join(" ");
        if (/金江/.test(campusText) || /金江/.test(locationText)) return false;
        return /(?:第三教学楼|公共实训)/.test(locationText) ||
            /(?:^|[^一二三四五六七八九十\d])(?:第?\s*三\s*教|3\s*教)/.test(locationText);
    }

    function resolveBuildingTiming(rawCourse, startSection, endSection, baseSlotMap) {
        if (startSection > 4 || endSection < 3) return null;
        const staggered = isStaggeredArea(rawCourse);
        const p34Table = staggered ? STAGGERED_P34 : STANDARD_P34;

        const targetSlots = [];
        let differsFromBase = false;
        for (let s = startSection; s <= endSection; s++) {
            const baseSlot = baseSlotMap.get(s) || null;
            const targetSlot = p34Table[s] || baseSlot || KNOWN_OUTER_SLOTS[s] || null;
            if (!targetSlot) return null;
            targetSlots.push(targetSlot);
            if (!baseSlot || baseSlot.startTime !== targetSlot.startTime || baseSlot.endTime !== targetSlot.endTime) {
                differsFromBase = true;
            }
        }

        if (!differsFromBase || targetSlots.length === 0) return null;
        return {
            isCustomTime: true,
            customStartTime: targetSlots[0].startTime,
            customEndTime: targetSlots[targetSlots.length - 1].endTime,
            customPeriodTimes: targetSlots.map((t) => `${t.number},${t.startTime}-${t.endTime}`).join(";")
        };
    }

    function parseJsonData(jsonData, timeSlots) {
        if (!jsonData || !Array.isArray(jsonData.kbList)) return [];

        const baseSlotMap = new Map();
        if (Array.isArray(timeSlots)) {
            for (const slot of timeSlots) {
                if (slot && slot.number > 0) baseSlotMap.set(slot.number, slot);
            }
        }

        const merged = new Map();
        for (const rawCourse of jsonData.kbList) {
            if (!rawCourse || !rawCourse.kcmc || !rawCourse.xqj || !rawCourse.jcs || !rawCourse.zcd) {
                continue;
            }

            const weeksArray = parseWeeks(rawCourse.zcd);
            if (weeksArray.length === 0) continue;

            const sectionMatch = /^(\d+)(?:\s*[-–—至]\s*(\d+))?$/.exec(String(rawCourse.jcs).trim());
            if (!sectionMatch) continue;
            const startSection = Number(sectionMatch[1]);
            const endSection = Number(sectionMatch[2] != null ? sectionMatch[2] : sectionMatch[1]);
            const day = Number(rawCourse.xqj);
            if (!(day >= 1 && day <= 7 && startSection >= 1 && endSection >= startSection)) {
                continue;
            }

            const name = String(rawCourse.kcmc).trim();
            const teacher = String(rawCourse.xm || "").trim();
            const position = String(rawCourse.cdmc || "").trim();
            const timing = resolveBuildingTiming(rawCourse, startSection, endSection, baseSlotMap);

            const key = [
                name,
                teacher,
                position,
                day,
                startSection,
                endSection,
                timing ? timing.customStartTime : "",
                timing ? timing.customEndTime : "",
                timing ? timing.customPeriodTimes : ""
            ].join("|");

            if (!merged.has(key)) {
                const entry = {
                    name,
                    teacher,
                    position,
                    day,
                    startSection,
                    endSection,
                    weeks: new Set()
                };
                if (timing) {
                    entry.isCustomTime = true;
                    entry.customStartTime = timing.customStartTime;
                    entry.customEndTime = timing.customEndTime;
                    entry.customPeriodTimes = timing.customPeriodTimes;
                }
                merged.set(key, entry);
            }
            const target = merged.get(key);
            for (const week of weeksArray) target.weeks.add(week);
        }

        return Array.from(merged.values(), (entry) => ({
            ...entry,
            weeks: Array.from(entry.weeks).sort((a, b) => a - b)
        })).sort((a, b) =>
            a.day - b.day ||
            a.startSection - b.startSection ||
            a.name.localeCompare(b.name)
        );
    }

    async function promptUserToStart() {
        return await bp.showAlert(
            "四川机电职业技术学院课表导入",
            "导入前请确认已在校园网内通过校内门户(192.168.73.155/personal-center)登录并进入教务系统；在任意页面直接执行导入即可，无需进入课表查询页面。",
            "好的，开始导入"
        );
    }

    async function fetchAcademicOptions() {
        for (const candidate of candidateRequests("/kbcx/xskbcx_cxXskbcxIndex.html")) {
            try {
                const response = await fetch(candidate.url, { method: "GET", credentials: "include" });
                if (!response.ok) continue;
                const htmlText = await response.text();
                const doc = new DOMParser().parseFromString(htmlText, "text/html");

                const allYearOptions = Array.from(doc.querySelectorAll("#xnm option"))
                    .filter((opt) => opt.value !== "")
                    .map((opt) => ({
                        value: opt.value,
                        text: opt.textContent.trim(),
                        selected: opt.selected
                    }));
                const semesterOptions = Array.from(doc.querySelectorAll("#xqm option"))
                    .filter((opt) => opt.value !== "")
                    .map((opt) => ({
                        value: opt.value,
                        text: opt.textContent.trim(),
                        selected: opt.selected
                    }));

                if (allYearOptions.length === 0 || semesterOptions.length === 0) continue;

                const defaultSemesterIndex = Math.max(0, semesterOptions.findIndex((opt) => opt.selected));
                const selectedIndex = allYearOptions.findIndex((opt) => opt.selected);
                if (selectedIndex === -1) {
                    return {
                        yearOptions: allYearOptions.slice(0, 5),
                        semesterOptions,
                        defaultYearIndex: 0,
                        defaultSemesterIndex
                    };
                }

                const start = Math.max(0, selectedIndex - 2);
                const end = Math.min(allYearOptions.length, selectedIndex + 3);
                return {
                    yearOptions: allYearOptions.slice(start, end),
                    semesterOptions,
                    defaultYearIndex: selectedIndex - start,
                    defaultSemesterIndex
                };
            } catch (_) {}
        }
        return null;
    }

    async function selectAcademicYearAndSemester() {
        const optionsData = await fetchAcademicOptions();
        if (!optionsData) {
            throw new Error("从教务系统读取学年学期失败，请确认登录状态有效且处于校内网络");
        }

        const { yearOptions, semesterOptions, defaultYearIndex, defaultSemesterIndex } = optionsData;

        const yearIndex = await bp.showSingleSelection(
            "选择学年",
            JSON.stringify(yearOptions.map((item) => item.text)),
            defaultYearIndex
        );
        if (yearIndex === null || yearIndex === undefined || yearIndex === -1 || !yearOptions[yearIndex]) return null;

        const semesterIndex = await bp.showSingleSelection(
            "选择学期",
            JSON.stringify(semesterOptions.map((item) => item.text)),
            defaultSemesterIndex
        );
        if (semesterIndex === null || semesterIndex === undefined || semesterIndex === -1 || !semesterOptions[semesterIndex]) return null;

        return {
            academicYear: yearOptions[yearIndex].value,
            semesterCode: semesterOptions[semesterIndex].value
        };
    }

    async function fetchSemesterStartDate(academicYear, semesterCode) {
        for (const candidate of candidateRequests("/kbcx/xskbcxZccx_cxZcByXnxq.html")) {
            try {
                const response = await fetch(candidate.url, {
                    method: "POST",
                    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
                    body: `xnm=${encodeURIComponent(academicYear)}&xqm=${encodeURIComponent(semesterCode)}`,
                    credentials: "include"
                });
                if (!response.ok) continue;
                const json = await response.json();
                if (Array.isArray(json) && json.length > 0) {
                    const firstWeekObj = json.find((item) => String(item.zs) === "1" || String(item.zsmc) === "1") || json[0];
                    const matchStr = String(firstWeekObj.rq || firstWeekObj.zcrq || firstWeekObj.ksrq || "").match(/(\d{4}-\d{2}-\d{2})/);
                    if (matchStr) return matchStr[1];
                }
            } catch (_) {}
        }
        return null;
    }

    async function requestRjcSlots(academicYear, semesterCode, campusId) {
        const baseParams = "xnm=" + encodeURIComponent(academicYear) +
            "&xqm=" + encodeURIComponent(semesterCode) +
            "&kzlx=ck&xsdm=&kclbdm=&kclxdm=" +
            (campusId ? "&xqh_id=" + encodeURIComponent(campusId) : "");

        for (const candidate of candidateRequests("/kbcx/xskbcx_cxRjc.html")) {
            try {
                const response = await fetch(candidate.url, {
                    method: "POST",
                    headers: {
                        "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
                        "X-Requested-With": "XMLHttpRequest"
                    },
                    body: baseParams,
                    credentials: "include"
                });
                if (!response.ok) continue;

                let data = JSON.parse(await response.text());
                if (data && !Array.isArray(data) && Array.isArray(data.data)) {
                    data = data.data;
                }
                if (!Array.isArray(data)) continue;

                const slotMap = new Map();
                for (const item of data) {
                    if (!item || typeof item !== "object") continue;
                    const number = Number(item.jcdm != null ? item.jcdm : item.jcmc);
                    let startTime = "";
                    let endTime = "";
                    if (item.qssj != null && item.jssj != null) {
                        startTime = normalizeClock(item.qssj);
                        endTime = normalizeClock(item.jssj);
                    } else if (item.sksj) {
                        const sksjParts = String(item.sksj).split(/[~\-—至到]/);
                        if (sksjParts.length >= 2) {
                            startTime = normalizeClock(sksjParts[0]);
                            endTime = normalizeClock(sksjParts[1]);
                        }
                    }
                    if (!(number > 0) || !startTime || !endTime || startTime >= endTime) continue;
                    // 若同一节次出现多条记录，优先保留全校主作息（3-4节为 10:10-10:50 / 11:05-11:45）
                    const existing = slotMap.get(number);
                    const standard = STANDARD_P34[number];
                    if (!existing || (standard && startTime === standard.startTime && endTime === standard.endTime)) {
                        slotMap.set(number, { number, startTime, endTime });
                    }
                }

                const timeSlots = Array.from(slotMap.values()).sort((a, b) => a.number - b.number);
                if (timeSlots.length > 0) return timeSlots;
            } catch (_) {}
        }
        return null;
    }

    async function fetchAndParseTimeSlots(academicYear, semesterCode, kbList) {
        const direct = await requestRjcSlots(academicYear, semesterCode, "");
        if (direct && direct.length > 0) return direct;

        if (Array.isArray(kbList)) {
            const counts = new Map();
            for (const row of kbList) {
                if (row && row.xqh_id) {
                    counts.set(row.xqh_id, (counts.get(row.xqh_id) || 0) + 1);
                }
            }
            const primaryCampus = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
            if (primaryCampus) {
                return await requestRjcSlots(academicYear, semesterCode, primaryCampus);
            }
        }
        return null;
    }

    function buildCourseConfig(courses, startDate, firstDayOfWeek, timeSlots) {
        if (!startDate) return null;
        let maxWeek = 0;
        for (const course of courses) {
            for (const week of course.weeks) {
                if (week > maxWeek) maxWeek = week;
            }
        }
        const config = {
            semesterStartDate: startDate,
            semesterTotalWeeks: Math.max(maxWeek, 20),
            firstDayOfWeek: firstDayOfWeek
        };
        if (Array.isArray(timeSlots) && timeSlots.length > 0) {
            const toMin = (hhmm) => {
                const [h, m] = hhmm.split(":").map(Number);
                return h * 60 + m;
            };
            const first = timeSlots[0];
            config.defaultClassDuration = Math.max(1, toMin(first.endTime) - toMin(first.startTime));
            if (timeSlots.length > 1) {
                const gap = toMin(timeSlots[1].startTime) - toMin(first.endTime);
                if (gap >= 0) config.defaultBreakDuration = gap;
            }
        }
        return config;
    }

    async function fetchRawSchedule(academicYear, semesterCode) {
        toast("正在请求课表数据...");
        const body = `xnm=${encodeURIComponent(academicYear)}&xqm=${encodeURIComponent(semesterCode)}&kzlx=ck&xsdm=&kclbdm=`;
        let lastError = null;

        for (const candidate of candidateRequests("/kbcx/xskbcx_cxXsgrkb.html")) {
            try {
                const [courseResponse, startDate] = await Promise.all([
                    fetch(candidate.url, {
                        method: "POST",
                        headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
                        body,
                        credentials: "include"
                    }),
                    fetchSemesterStartDate(academicYear, semesterCode)
                ]);

                if (!courseResponse.ok) {
                    lastError = `网络请求失败（HTTP ${courseResponse.status}）`;
                    continue;
                }

                const jsonText = await courseResponse.text();
                if (jsonText.indexOf("登录") !== -1 && jsonText.indexOf("密码") !== -1) {
                    lastError = "课表接口返回了登录页面，登录会话已失效";
                    continue;
                }

                let jsonData;
                try {
                    jsonData = JSON.parse(jsonText);
                } catch (_) {
                    lastError = "教务返回格式错误";
                    continue;
                }

                if (!jsonData || !Array.isArray(jsonData.kbList) || jsonData.kbList.length === 0) {
                    throw new Error("未找到任何课程数据，请确认登录状态有效、所选学年学期正确，或本学期无课");
                }

                const rawFirstDay = Number(jsonData.qsxqj);
                const firstDayOfWeek = (rawFirstDay >= 1 && rawFirstDay <= 7) ? rawFirstDay : 1;
                return { jsonData, startDate, firstDayOfWeek };
            } catch (error) {
                if (error && /未找到任何课程数据/.test(error.message)) throw error;
                lastError = error && error.message ? error.message : String(error);
            }
        }

        throw new Error(lastError || "请求教务课表失败");
    }

    try {
        const alertConfirmed = await promptUserToStart();
        if (!alertConfirmed) {
            toast("用户取消了导入。");
            return;
        }

        const selection = await selectAcademicYearAndSemester();
        if (selection === null) {
            toast("导入已取消。");
            return;
        }

        const { jsonData, startDate, firstDayOfWeek } = await fetchRawSchedule(
            selection.academicYear,
            selection.semesterCode
        );

        const timeSlots = await fetchAndParseTimeSlots(
            selection.academicYear,
            selection.semesterCode,
            jsonData.kbList
        );

        const courses = parseJsonData(jsonData, timeSlots);
        if (courses.length === 0) {
            throw new Error("未找到任何课程数据，请确认登录状态有效、所选学年学期正确，或本学期无课");
        }

        toast(`正在保存 ${courses.length} 门课程...`);
        const savedCourses = await bp.saveImportedCourses(JSON.stringify(courses));
        if (savedCourses === false || savedCourses === null) {
            throw new Error("课程保存失败");
        }

        const config = buildCourseConfig(courses, startDate, firstDayOfWeek, timeSlots);
        if (!config) {
            toast("未取到本学期开学日期，已跳过课表配置，请在应用内手动设置开学日期。");
        } else {
            const savedConfig = await bp.saveCourseConfig(JSON.stringify(config));
            if (savedConfig === false || savedConfig === null) {
                throw new Error("课表配置保存失败");
            }
            toast(`开学日期 ${config.semesterStartDate}，总周数 ${config.semesterTotalWeeks} 周。`);
        }

        if (!timeSlots || timeSlots.length === 0) {
            toast("未能读取该校真实作息时间，已跳过作息导入，请手动设置节次时间。");
        } else {
            if (typeof bp.savePresetTimeSlots !== "function") {
                throw new Error("拾光桥不支持作息保存");
            }
            const savedSlots = await bp.savePresetTimeSlots(JSON.stringify(timeSlots));
            if (savedSlots === false || savedSlots === null) {
                throw new Error("作息保存失败");
            }
            toast(`预设时间段导入成功（${timeSlots.length} 节）。`);
        }

        toast(`课程导入成功，共导入 ${courses.length} 门课程！`);
        if (bd && typeof bd.notifyTaskCompletion === "function") {
            bd.notifyTaskCompletion();
        }
    } catch (error) {
        const message = error && error.message ? error.message : String(error);
        toast("导入失败：" + message);
        throw error;
    }
})();
