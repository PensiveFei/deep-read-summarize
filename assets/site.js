(() => {
  'use strict';
  const $ = (s) => document.querySelector(s),
    $$ = (s) => Array.from(document.querySelectorAll(s));
  function setPressed(s, btn) {
    const buttons = $$(s);
    const previous = buttons.findIndex((el) => el.getAttribute('aria-pressed') === 'true');
    const index = buttons.indexOf(btn);
    if (index === previous) return;
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(btn === b)));
    if (previous < 0) return;
    const dir = index > previous ? 1 : -1;
    if (btn.hasAttribute('data-case')) panel($('#casepaper'), dir);
    if (btn.hasAttribute('data-version')) panel($('#version'), dir);
    if (btn.hasAttribute('data-install')) panel($('#instructions'), dir);
    if (btn.hasAttribute('data-lab')) {
      const content = $('#' + btn.dataset.lab);
      reveals?.unobserve(content);
      panel(content, dir);
      if (content.id === 'runs') bars();
    }
  }
  const pop = $('#pop'),
    sheet = $('#popcontent');
  function display(body) {
    if (typeof body === 'string') sheet.innerHTML = body;
    else sheet.replaceChildren(body);
    if (!pop.open) pop.showModal();
    else {
      $('.closer').focus();
      panel(sheet);
    }
    pop.scrollTop = 0;
  }
  $('.closer').onclick = () => pop.close();
  pop.addEventListener('click', (e) => {
    if (e.target === pop) pop.close();
  });
  const menu = $('#menu');
  function expand(on) {
    $('#nav').classList.toggle('open', on);
    menu.setAttribute('aria-expanded', String(on));
    menu.setAttribute('aria-label', on ? '收起菜单' : '打开菜单');
    menu.innerHTML = on
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5l14 14M5 19L19 5"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>';
  }
  menu.onclick = () => expand(menu.getAttribute('aria-expanded') !== 'true');
  document.addEventListener('click', (e) => {
    if (!e.composedPath().includes(menu) && $('#nav').classList.contains('open')) expand(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('#nav').classList.contains('open')) {
      expand(false);
      menu.focus();
    }
  });
  // Let ordinary scrolling, modified clicks and history navigation keep their native behavior.
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const canMove = () => !reduce.matches && !!Element.prototype.animate;
  const ease = 'cubic-bezier(.18,.76,.22,1)';
  const animations = new Map();
  function move(el, start, end, duration = 420, delay = 0) {
    if (!el || !canMove()) return;
    animations.get(el)?.cancel();
    const a = el.animate([start, end], { duration, delay, easing: ease, fill: 'backwards' });
    animations.set(el, a);
    const clear = () => {
      if (animations.get(el) === a) animations.delete(el);
    };
    a.oncancel = a.onfinish = clear;
  }
  function panel(el, direction = 1) {
    move(el, { opacity: 0.34, translate: direction * 15 + 'px 0' }, { opacity: 1, translate: 'none' }, 310);
  }
  function bars() {
    $$('#timings .bar').forEach((bar, i) =>
      move(bar, { scale: '.025 1' }, { scale: '1 1' }, 650, 90 + i * 100),
    );
  }
  const navBar = $('#nav'),
    nav = $$('.nav a'),
    targets = nav.map((a) => $(a.hash));
  let selected = -1;
  function highlight(index, resize = false) {
    if (index === selected && !resize) return;
    selected = index;
    nav.forEach((a, i) => {
      if (i === index) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    });
    const link = nav[index];
    navBar.style.setProperty('--cursor-x', link.offsetLeft + 'px');
    navBar.style.setProperty('--cursor-width', link.offsetWidth + 'px');
  }
  let pending;
  function active(resize = false) {
    if (pending) return;
    let i = 0;
    // History restores the reading position, which can be between two headings.
    const readingLine = Math.min(440, (innerHeight + $('#mast').offsetHeight) / 2);
    targets.forEach((s, j) => {
      if (s.getBoundingClientRect().top < readingLine) i = j;
    });
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 3) i = targets.length - 1;
    highlight(i, resize);
  }
  active();
  navBar.classList.add('tracked');
  addEventListener('scroll', () => active(), { passive: true });
  addEventListener('resize', () => active(true));
  if ('ResizeObserver' in window) new ResizeObserver(() => active(true)).observe(navBar);

  // Each visible row shares one beat. Subsequent rows are revealed when they actually enter the viewport.
  const pieces = [
    '.hero-text > *',
    '.illus',
    '#features',
    '.trace > *',
    '.research-body > .kicker',
    '.research-title',
    '.topic',
    '.research-news > h3',
    '.labheading',
    '.labcontent',
    '.desc',
    '.bookcard',
    '.community .lead > *',
    '.paths article',
  ].join(',');
  function enter(el, direction, delay) {
    const art = el.matches('.topic,.bookcard,.illus');
    const shift = art ? 32 : 19;
    const start = { opacity: art ? 0.16 : 0.24, translate: '0 ' + direction * shift + 'px' };
    const end = { opacity: 1, translate: 'none' };
    if (art) {
      start.scale = '.967';
      end.scale = '1';
    }
    move(el, start, end, art ? 570 : 460, delay);
    if (el.id === 'runs') bars();
  }
  const reveals =
    'IntersectionObserver' in window
      ? new IntersectionObserver(
          (entries) => {
            let count = 0;
            for (const { target, isIntersecting } of entries) {
              if (!isIntersecting) continue;
              reveals.unobserve(target);
              enter(target, 1, Math.min(3, count++) * 55);
            }
          },
          { rootMargin: '0px 0px -4% 0px', threshold: 0.04 },
        )
      : null;
  function arrive(section, direction) {
    const items = Array.from(section.querySelectorAll(pieces));
    if (section.id === 'community') items.push($('.footer'));
    if (section.id === 'product' && $('.metrics.arrived')) items.push($('#impact'));
    const mastHeight = $('#mast').offsetHeight;
    const visible = items.filter((el) => {
      const box = el.getBoundingClientRect();
      return box.height > 0 && box.bottom > mastHeight && box.top < innerHeight;
    });
    visible.forEach((el, i) => {
      reveals?.unobserve(el);
      enter(el, direction, Math.min(i, 6) * 48);
    });
  }
  function cancelTrip() {
    if (!pending) return;
    pending.onfinish = null;
    pending.cancel();
    pending = null;
    active(true);
  }
  function travel(anchor, target) {
    cancelTrip();
    const section = target.closest('main > section');
    const index = targets.indexOf(section);
    const offset = target.getBoundingClientRect().top - $('#mast').offsetHeight;
    const direction = offset < 0 ? -1 : 1;
    const distance = Math.min(
      Math.abs(offset),
      direction === 1 ? Math.max(0, document.documentElement.scrollHeight - innerHeight - scrollY) : scrollY,
    );
    highlight(index);
    function land() {
      pending?.cancel();
      pending = null;
      // Setting the real fragment preserves deep links, back/forward and keyboard navigation.
      const root = document.documentElement;
      root.classList.add('landing');
      try {
        if (location.hash !== anchor.hash) location.hash = anchor.hash;
        target.scrollIntoView({ block: 'start', behavior: 'instant' });
      } finally {
        root.classList.remove('landing');
      }
      active(true);
      if (distance > 6) arrive(section, direction);
    }
    if (distance < 72) {
      land();
      return;
    }
    // A very short outgoing fade avoids flying through every intermediate section.
    pending = document
      .querySelector('main')
      .animate([{ opacity: 1 }, { opacity: 0.26 }], { duration: 115, easing: 'ease-in', fill: 'forwards' });
    pending.onfinish = land;
  }
  document.addEventListener('click', (e) => {
    if (
      !canMove() ||
      e.defaultPrevented ||
      e.button !== 0 ||
      e.shiftKey ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey
    )
      return;
    const a = e.target.closest('a[href^="#"]');
    if (!a || a.target || a.hasAttribute('download') || !a.hash) {
      cancelTrip();
      return;
    }
    const target = document.getElementById(a.hash.slice(1));
    if (!target || !targets.includes(target.closest('main > section'))) return;
    e.preventDefault();
    travel(a, target);
  });
  for (const event of ['wheel', 'touchstart', 'keydown', 'popstate']) {
    addEventListener(event, cancelTrip, { passive: true });
  }
  reduce.addEventListener('change', () => {
    if (!reduce.matches) return;
    pending?.finish();
    animations.forEach((a) => a.cancel());
  });

  function setTheme(mode) {
    document.documentElement.dataset.theme = mode;
    const isDark = mode === 'dark';
    $('#mode').innerHTML = isDark
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z"/></svg>';
    $('#mode').setAttribute('aria-label', isDark ? '切换至浅色模式' : '切换至深色模式');
    $('meta[name="theme-color"]').content = isDark ? '#071327' : '#ffffff';
    window.paintDeepRead?.();
  }
  $('#mode').onclick = () => {
    const m = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(m);
    try {
      localStorage.setItem('dr-theme', m);
    } catch {}
  };
  const records = [
    {
      id: 'chain-of-thought',
      title: '思维链提示与模型推理',
      kind: '论文',
      author: 'Wei 等 · 2022',
      name: 'Chain-of-Thought Prompting Elicits Reasoning in Large Language Models',
      url: 'https://arxiv.org/abs/2201.11903v2',
      ref: '表 12 · 第 17 页',
      evidence: 'https://arxiv.org/pdf/2201.11903v2#page=17',
      question: '56.5% 和 58.1% 差在哪一步？',
      cols: ['PaLM 540B', 'GSM8K 准确率'],
      rows: [
        ['标准提示', '17.9%'],
        ['思维链提示', '56.5%'],
        ['思维链提示 + 计算器', '58.1%'],
      ],
      answer:
        '在这组实验里，加上外部计算器后，准确率又提高了 1.6 个百分点。引用 58.1% 时，需要写清计算器参与了运算。',
      times: ['1414.169', '1829.447', null],
      note: '第 2.5 节把表 4 的示例称作反例。附录中的 54% 指需要大幅修改的错误答案占比。',
      qwen: '引文行号核验通过，整篇自动质检未通过。',
      dev: '质检中断，未取得最终笔记。初稿将表 14 的最终答案错误归因于中间步骤。',
    },
    {
      id: 'emotional-intelligence',
      title: '大语言模型的情绪智力',
      kind: '论文',
      author: 'Wang 等 · 2023',
      name: 'Emotional Intelligence of Large Language Models',
      url: 'https://arxiv.org/abs/2307.09042v2',
      ref: '表 1 · 第 10 页',
      evidence: 'https://arxiv.org/pdf/2307.09042v2#page=10',
      question: 'EQ 更高，回答就更像人吗？',
      cols: ['模型', 'EQ', '与人类答题模式的相关系数'],
      rows: [
        ['GPT-4', '117', '0.28'],
        ['Koala', '83', '0.43'],
      ],
      answer: 'GPT-4 在这项测验里得分更高，Koala 的答题模式却与人类更相似。两项指标衡量的是不同问题。',
      times: ['806.071', '1272.116', '1072.307'],
      note: '原文表 1 把 GPT-4 的参数量标为未知，旧笔记中写成 175B 有误。',
      qwen: '引文行号核验通过，整篇自动质检未通过。',
      dev: '第二次修订纠正了参数量。10 条引文都能定位，只有 4 条同时匹配审核证据。',
    },
    {
      id: 'intro-to-llms-video',
      title: '大语言模型入门',
      kind: '视频',
      author: 'Andrej Karpathy · 2023',
      name: '[1hr Talk] Intro to Large Language Models',
      url: 'https://youtu.be/zjkBMFhNj_g',
      ref: '时间码 · 05:13',
      evidence: 'https://youtu.be/zjkBMFhNj_g?t=313',
      question: '6,000 块 GPU 用在哪个阶段？',
      cols: ['讲座片段', '讨论内容'],
      rows: [
        ['00:26', '运行模型所需的文件'],
        ['05:13', '预训练约需 6,000 块 GPU'],
        ['05:21', '约 12 天，估算成本约 200 万美元'],
      ],
      answer:
        '讲者用这些数字估算一次预训练的资源需求。不能把这组数字当成运行模型的硬件要求。时间位置以英文自动字幕为准。',
      times: ['1141.025', '1505.420', '1185.967'],
      note: '自动字幕存在误听，笔记第 2.7 节中的 29:34 与标注行号相差一行。',
      qwen: '引文行号未完成核验，整篇自动质检未通过。',
      dev: '较早一次完整运行。8 条引文均可定位，其中一条审核摘录越过了标注行。后一次修订中断。',
    },
  ];
  function table(cols, rows) {
    return (
      '<table><thead><tr>' +
      cols.map((x) => '<th scope="col">' + x + '</th>').join('') +
      '</tr></thead><tbody>' +
      rows.map((r) => '<tr>' + r.map((x) => '<td>' + x + '</td>').join('') + '</tr>').join('') +
      '</tbody></table>'
    );
  }
  function showCase(i) {
    const r = records[i];
    setPressed('[data-case]', $('[data-case="' + i + '"]'));
    $('#casepaper').innerHTML =
      '<div class="casehead"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h7v7l-4 7H3l3-7H3V5ZM14 5h7v7l-4 7h-3l3-7h-3Z"/></svg>原文抽查</span>' +
      r.ref +
      '</div><h3>' +
      r.question +
      '</h3>' +
      table(r.cols, r.rows) +
      '<p>' +
      r.answer +
      '</p><div class="caselinks"><a href="' +
      r.evidence +
      '">' +
      (i === 2 ? '播放原片段' : '打开论文原表') +
      '</a><button data-note="' +
      i +
      '">对照笔记</button></div>';
  }
  $$('[data-case]').forEach((b) => (b.onclick = () => showCase(+b.dataset.case)));
  showCase(0);
  $('#shelf').innerHTML = records
    .map(
      (r, i) =>
        '<article class="bookcard"><canvas width="760" height="315" aria-hidden="true"></canvas><div class="bookbody"><div class="cardrow"><span>' +
        r.kind +
        '</span><span>' +
        r.author +
        '</span></div><h3>' +
        r.title +
        '</h3><p>' +
        r.question +
        '</p><div class="cardrow"><button data-note="' +
        i +
        '">版本对照</button><a href="https://github.com/PensiveFei/deep-read-summarize/blob/v0.9.1/examples/' +
        r.id +
        '.md">阅读笔记</a></div></div></article>',
    )
    .join('');
  function tabs(names, type, i) {
    return (
      '<div class="switch" aria-label="选择' +
      (type === 'version' ? '笔记版本' : '运行方式') +
      '">' +
      names
        .map(
          (n, j) =>
            '<button data-' + type + '="' + j + '" aria-pressed="' + (j === i) + '">' + n + '</button>',
        )
        .join('') +
      '</div>'
    );
  }
  function note(i) {
    const r = records[i];
    display(
      '<div class="kicker">' +
        r.kind +
        ' · ' +
        r.author +
        '</div><h2 id="popTitle">' +
        r.title +
        '</h2><p class="small"><a href="' +
        r.url +
        '">' +
        r.name +
        '</a></p>' +
        tabs(['DeepSeek', '千问', '开发候选'], 'version', 0) +
        '<div id="version" aria-live="polite"></div>',
    );
    function select(j) {
      const file =
        [
          'https://github.com/PensiveFei/deep-read-summarize/blob/v0.9.1/examples/',
          'https://github.com/PensiveFei/deep-read-summarize/blob/v0.9.1/examples/archive/2026-12-18-qwen3.5-4b/',
          'https://github.com/PensiveFei/deep-read-summarize/blob/v0.9.1/notes/2026-12-18-flash-091/',
        ][j] +
        r.id +
        '.md';
      setPressed('[data-version]', $('[data-version="' + j + '"]'));
      const v = j === 2 ? '0.9.1 开发候选' : '0.9.0';
      const host = j === 1 ? 'Qwen3.5-4B · 本地 CPU' : 'deepseek-flash · DSH';
      const t = r.times[j];
      $('#version').innerHTML =
        '<h3>DeepRead ' +
        v +
        '</h3><p class="num">' +
        host +
        '</p><p>' +
        (t ? (j === 1 ? '本地精读' : '插件全程') + ' ' + t + ' 秒 · 自动质检未通过' : '未交付 · 无完整耗时') +
        '</p><p class="notice">' +
        [r.note, r.qwen, r.dev][j] +
        '</p><p class="small">2026.12.18 运行。三组设置、宿主与计时范围不同，数据只用于回查单次运行。</p><div class="actions">' +
        (t ? '<a class="btn main" href="' + file + '">打开完整笔记</a>' : '') +
        '<a class="btn light" href="' +
        [
          'https://github.com/PensiveFei/deep-read-summarize/blob/v0.9.1/examples/README.md',
          'https://github.com/PensiveFei/deep-read-summarize/blob/v0.9.1/examples/archive/2026-12-18-qwen3.5-4b/README.md',
          'https://github.com/PensiveFei/deep-read-summarize/blob/v0.9.1/notes/2026-12-18-flash-091/README.md',
        ][j] +
        '">查看运行记录</a></div>';
    }
    $$('[data-version]').forEach((b) => (b.onclick = () => select(+b.dataset.version)));
    select(0);
  }
  const step = ['获取与分块', '分块精读', '合稿', '质检与修订'];
  const runs = [
    ['情绪智力论文', 1072.307, 20.361, 175.396, 116.002, 758.798],
    ['大模型入门讲座', 1185.967, 23.628, 141.267, 134.055, 885.271],
  ];
  $('#timings').innerHTML = runs
    .map(
      ([name, total, ...times]) =>
        '<div><div class="rowdesc">' +
        name +
        '<span>' +
        total.toFixed(3) +
        ' s</span></div><div class="bar" role="img" aria-label="' +
        name +
        '，' +
        times.map((n, i) => step[i] + n + ' 秒').join('，') +
        '">' +
        times
          .map(
            (v, i) =>
              '<span class="d' +
              i +
              '" title="' +
              step[i] +
              ' ' +
              v.toFixed(3) +
              ' 秒" style="width:' +
              v / 12 +
              '%"></span>',
          )
          .join('') +
        '</div></div>',
    )
    .join('');
  $('#legend').innerHTML = step.map((n, i) => '<span><i class="d' + i + '"></i>' + n + '</span>').join('');
  $('#legend').insertAdjacentHTML(
    'afterend',
    '<details><summary>分项耗时与核验结果</summary>' +
      table(
        ['阶段（秒）', '论文', '讲座'],
        step.map((n, i) => [n, ...runs.map((r) => r[2 + i].toFixed(3))]),
      ) +
      '<p class="small">论文缺少两块审核证据，10 条引文中有 4 条能同时匹配摘录和行号。讲座的 8 条引文均可定位，一条审核摘录多取了上一行的一个词。</p></details>',
  );
  $$('[data-lab]').forEach(
    (b) =>
      (b.onclick = () => {
        setPressed('[data-lab]', b);
        ['runs', 'method'].forEach((x) => ($('#' + x).hidden = b.dataset.lab !== x));
      }),
  );
  function cmd(s) {
    return (
      '<div class="cmd"><code>' +
      s +
      '</code><button data-copy aria-live="polite"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM15 6V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1"/></svg>复制</button></div>'
    );
  }
  function start() {
    display(
      '<div class="kicker">Quick start</div><h2 id="popTitle">开始使用 DeepRead</h2>' +
        tabs(['DSH Desktop', 'Node CLI'], 'install', 0) +
        '<div id="instructions" aria-live="polite"></div><p class="small">实际运行需要可用的模型和授权，可能产生费用。请先确认所选材料允许发送给模型服务。</p><a class="link" href="https://github.com/PensiveFei/deep-read-summarize#开始使用"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6C9 4 6 3.5 2 4v15c4-.5 7 0 10 2 3-2 6-2.5 10-2V4c-4-.5-7 0-10 2v15"/></svg>完整使用文档</a>',
    );
    function select(i) {
      setPressed('[data-install]', $('[data-install="' + i + '"]'));
      $('#instructions').innerHTML = i
        ? '<p>安装 Node.js 18 或更新版本。在独立目录安装 0.9.1，准备本地 UTF-8 文本文件。</p>' +
          cmd('npm install --no-save --ignore-scripts deep-read-summarize@0.9.1') +
          '<p>在启动环境设置 <code>DEEPSEEK_API_KEY</code> 后，以下命令会将所选文件发送给 DeepSeek 官方接口。</p>' +
          cmd('./node_modules/.bin/deepread --provider deepseek --format markdown ./input.md') +
          '<p class="small">Windows 使用 <code>.\\node_modules\\.bin\\deepread.cmd</code>。CLI 只接收单个本地 .txt、.md 或 .markdown 文件。</p>'
        : '<p>首次打开 DSH Desktop 完成初始化，然后完全退出。使用桌面端随附的 DSH 命令安装插件。</p>' +
          cmd('dsh plugin --profile desktop add deep-read-summarize') +
          '<p>重新打开 DSH Desktop，在工作目录放好 input.md，向助手发送下面的请求。</p>' +
          cmd('请用精读插件为 ./input.md 生成简洁笔记，保存到 ./output/，告诉我最终文件路径。');
    }
    $$('[data-install]').forEach((b) => (b.onclick = () => select(+b.dataset.install)));
    select(0);
  }
  const formats = [
    [
      '论文',
      'arXiv · PDF · HTML',
      '按研究问题、方法、实验结果与局限整理。复杂表格、公式和双栏排版可能影响文本提取。',
      '请精读论文 https://arxiv.org/abs/2201.11903v2，整理方法、结果与实验条件，保留关键引文。',
    ],
    [
      '书籍',
      'PDF · EPUB · MOBI',
      '围绕主题串联章节与核心概念。扫描件通常需要先做 OCR。',
      '请精读 ./book.epub，按主题整理章节联系，保留原文摘录与出处。',
    ],
    [
      '视频',
      '字幕 · 可选本地转写',
      '优先读取可用字幕，环境支持时可尝试本地转写。实际覆盖范围取决于取得的文本。',
      '请用精读插件总结 https://youtu.be/zjkBMFhNj_g，保留关键观点的时间戳。',
    ],
    [
      '网页',
      '可访问的网页正文',
      '提取正文与标题，保留网页地址。需要登录或动态加载的正文可能获取不全。',
      '请用精读插件总结这个网页，区分原文观点和延伸思考，保留来源链接。',
    ],
    [
      '博客',
      '文章链接 · Markdown · HTML',
      '按小节梳理文章的观点、例证和代码块，标出结论的适用条件。',
      '请精读 ./article.md，整理技术要点、示例和适用范围，标注小节出处。',
    ],
    [
      '代码仓库',
      '仓库链接 · 本地 Git 目录',
      '从同一提交中选读 README、入口、核心实现和测试，最多 8 个文件。输出保留文件路径与原始行号。',
      '请用精读插件阅读 https://github.com/PensiveFei/deep-read-summarize ，梳理入口和核心实现，标出文件路径与行号。',
    ],
  ];
  function source(i) {
    const [name, what, desc, example] = formats[i];
    display(
      '<div class="kicker">DeepRead · DSH</div><h2 id="popTitle">' +
        name +
        '精读</h2><p class="num">' +
        what +
        '</p><p>' +
        desc +
        '</p><p class="small">在 DSH 中使用，替换为你有权处理的材料。</p>' +
        cmd(example) +
        '<div class="actions"><button class="btn main" data-start>安装指南</button><a class="btn light" href="https://github.com/PensiveFei/deep-read-summarize#它能做什么">支持范围</a></div>',
    );
  }
  async function copy(b) {
    const text = b.previousElementSibling.textContent;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const r = document.createRange();
      r.selectNodeContents(b.previousElementSibling);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {}
      if (!ok) {
        b.textContent = '请手动复制';
        return;
      }
      s.removeAllRanges();
    }
    b.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12l5 5L20 6"/></svg>已复制';
    setTimeout(
      () =>
        (b.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM15 6V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1"/></svg>复制'),
      1900,
    );
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-start')) start();
    if (b.hasAttribute('data-copy')) copy(b);
    if (b.hasAttribute('data-source')) source(+b.dataset.source);
    if (b.hasAttribute('data-note')) note(+b.dataset.note);
  });
  $('#showqr').onclick = () =>
    display(
      '<div class="kicker">DeepRead</div><h2 id="popTitle">官网二维码</h2><img class="qrimage" src="assets/deepread-showcase-qr.png" alt="官网二维码"><p class="small"><a href="https://pensivefei.github.io/deep-read-summarize/">https://pensivefei.github.io/deep-read-summarize/</a></p><a class="btn main" href="assets/deepread-showcase-qr.png" download="DeepRead-GitHub-Pages-QR.png">下载二维码</a>',
    );
  // The scheduled workflow embeds one consistent snapshot. No visitor API requests.
  const { start: firstDay, daily, stars, forks, updated } = JSON.parse($('#impact-data').textContent);
  const sums = [];
  daily.forEach((qty, i) => sums.push(qty + (sums[i - 1] || 0)));
  const end = daily.length - 1;
  const format = (n) => n.toLocaleString('en-US');
  const isoDay = (i) => new Date(Date.parse(firstDay) + i * 86400000).toISOString().slice(0, 10);
  const dateLabel = (day) => day.replaceAll('-', '.');
  const shortDate = (i) => dateLabel(isoDay(i)).slice(5);
  const lastDay = isoDay(end);
  const pointDate = (i) => firstDay.slice(0, 4) === lastDay.slice(0, 4) ? shortDate(i) : dateLabel(isoDay(i));
  const dataHome = 'https://github.com/PensiveFei/deep-read-summarize';
  const npmRange = (from, to) =>
    'https://api.npmjs.org/downloads/range/' + isoDay(from) + ':' + isoDay(to) + '/deep-read-summarize';
  // Keep each link inside npm's single-package range limit, including after the first year.
  const sources = [];
  for (let from = 0; from <= end; from += 365) {
    const to = Math.min(from + 364, end);
    const label = end < 365 ? '查看 npm 每日原始数据' : 'npm 原始数据 ' + dateLabel(isoDay(from)) + ' – ' + dateLabel(isoDay(to));
    sources.push('<a class="link" href="' + npmRange(from, to) + '">' + label + '</a>');
  }
  const ticks = Array.from({ length: 5 }, (_, i) => {
    const offset = Math.round((end * i) / 4);
    const day = isoDay(offset);
    const label = end < 365 ? shortDate(offset) : day.slice(0, 7).replace('-', '.');
    return '<span title="' + day + '">' + label + '</span>';
  }).join('');
  const downloadsLink = $('a[data-insight="downloads"]');
  downloadsLink.href = npmRange(Math.max(0, end - 364), end);
  $('#npm-count').textContent = format(sums[end]);
  $('#star-count').textContent = format(stars);
  downloadsLink.setAttribute('aria-label', 'npm 下载次数 ' + format(sums[end]) + '，查看每日下载趋势');
  $('a[data-insight="stars"]').setAttribute('aria-label', 'Github star ' + format(stars) + '，查看仓库数据与社区收录');
  $('#metrics-date').textContent = 'npm 下载至 ' + dateLabel(lastDay) + ' · GitHub 更新于 ' + dateLabel(updated) + ' · ';
  const benchmarkURL = dataHome + '/blob/v0.9.1/benchmarks/quality/README.md';
  function pathFor(list, w, h, ceiling) {
    return list
      .map((n, i) =>
        [i ? 'L' : 'M', ((i * w) / end).toFixed(2), (h - (n * h) / ceiling).toFixed(2)].join(' '),
      )
      .join(' ');
  }
  function drawMini() {
    const line = pathFor(sums, 108, 40, sums[end]);
    $('.spark').innerHTML =
      '<svg viewBox="-2 -5 116 48" fill="none"><defs><linearGradient id="wisp" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".26"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="' +
      line +
      ' L108 42 H0Z" fill="url(#wisp)"/><path class="tracing" pathLength="1" d="' +
      line +
      '" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/><circle cx="108" cy="0" r="3.4" fill="currentColor"/></svg>';
  }
  drawMini();
  const milestones = [
    ['12.18', '0.9.1', '修复引文与时间戳核对，记录修订被拒绝的原因。'],
    ['12.16', '0.9.0', '加入本地文本精读和 Node CLI。'],
    ['12.07', '0.8.0', '支持根据模型的上下文容量规划分块。'],
    ['11.30', '0.7.0', '加入博客和代码仓库精读。'],
    ['08.21', '0.2.0', '首次在 npm 发布 deep-read-summarize。'],
  ];
  function versionTimeline() {
    return (
      '<h3>2026 年关键版本</h3><ol class="timeline">' +
      milestones
        .map(([d, v, t]) => '<li><time>' + d + '</time><b>v' + v + '</b><span>' + t + '</span></li>')
        .join('') +
      '</ol><p class="small">截至 12 月 18 日，npm 收录了 34 个已发布版本。这里选列其中五个。</p><div class="actions"><a class="btn main" href="' +
      dataHome +
      '/blob/v0.9.1/CHANGELOG.md">完整更新日志</a><a class="btn light" href="https://www.npmjs.com/package/deep-read-summarize?activeTab=versions">npm 版本列表</a></div>'
    );
  }
  const insights = {
    downloads: [
      'npm 下载趋势',
      '<div class="plot-head"><div class="readout"><span id="day"></span><strong id="value"></strong></div><div class="switch" aria-label="下载图表显示方式"><button data-series="all" aria-pressed="true">累计</button><button data-series="day" aria-pressed="false">每日</button></div></div><div class="plot"><svg viewBox="0 0 460 165" aria-hidden="true" preserveAspectRatio="none"></svg><input type="range" min="0" max="' +
        end +
        '" value="' +
        end +
        '" aria-label="选择统计日期，左右键逐日切换"></div><div class="ticks">' +
        ticks +
        '</div><p class="small" id="peak"></p><p class="small">统计期为 ' +
        dateLabel(firstDay) + ' 至 ' + dateLabel(lastDay) +
        '，按 UTC 自然日计算。重复安装和自动化流程都可能计入包下载次数，无法据此推算实际用户数。</p>' +
        sources.join('<br>'),
    ],
    stars: [
      'GitHub 与社区',
      '<div class="gh-numbers"><div><strong>' + format(stars) + '</strong>Github star</div><div><strong>' + format(forks) + '</strong>仓库分叉</div></div><p>截至 2026.12.18，DeepRead 已收录在 DSH 社区插件目录中。你可以从使用指南开始，也可以参与公开讨论，提出希望改进的功能。</p><div class="actions"><a class="btn main" href="' +
        dataHome +
        '/stargazers">查看 Github star</a><a class="btn light" href="https://github.com/dshworks/awesome-dsh-plugins/blob/1866e7c1660a8602cf4320dda9467890b2bb4f50/README.md#knowledge--research">查看社区收录</a></div><p class="small"><a href="' +
        dataHome +
        '/forks">查看仓库分叉</a> · 数据更新于 ' + dateLabel(updated) + '（UTC），实时数字可能变化。</p>',
    ],
    versions: ['从插件到精读引擎', versionTimeline()],
    benchmark: [
      '公开评测样本',
      '<p>精读质量基准 v1 收录论文、网页、书籍片段和视频逐字稿四类材料，每类各 4 份。</p><div class="sample-grid" aria-hidden="true">' +
        Array.from(
          { length: 16 },
          (_, i) => '<i class="' + (i % 4 === 3 ? 'excerpt' : 'fiction') + '"></i>',
        ).join('') +
        '</div><div class="sample-key"><span><i class="fiction"></i>12 份自编模拟材料</span><span><i class="excerpt"></i>4 份真实短摘录</span></div><p>这些短材料帮助检查笔记是否保留关键事实、引文和限制条件。参考标注仍需独立复核，样本量不足以推断整体准确率。</p><div class="actions"><a href="#lab" class="btn main" id="to-method">查看评测方法</a><a class="btn light" href="' +
        benchmarkURL +
        '">获取样本与模板</a></div>',
    ],
  };
  function plot() {
    const input = $('.plot input'),
      chart = $('.plot svg');
    let total = true;
    const peak = Math.max(...daily),
      peakDay = daily.indexOf(peak);
    $('#peak').textContent =
      '统计期内单日最高为 ' +
      peak +
      ' 次，出现在 ' +
      pointDate(peakDay) +
      '。拖动图中的圆点可查看每天的数据。';
    function point() {
      const i = Number(input.value),
        x = (i / end) * 460,
        y = 165 - (total ? sums[i] / sums[end] : daily[i] / peak) * 153;
      $('#day').textContent = pointDate(i) + (total ? ' 累计下载' : ' 当日下载');
      $('#value').textContent = format(total ? sums[i] : daily[i]);
      input.setAttribute('aria-valuetext', $('#day').textContent + ' ' + $('#value').textContent + ' 次');
      $('.marker').setAttribute('transform', 'translate(' + x + ',' + y + ')');
      $('.marker path').setAttribute('d', 'M0 0 V' + (165 - y));
    }
    function draw() {
      const line = pathFor(total ? sums : daily, 460, 153, total ? sums[end] : peak);
      chart.innerHTML =
        '<defs><linearGradient id="glow" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".27"/><stop offset="1" stop-color="currentColor" stop-opacity=".015"/></linearGradient></defs><path d="M0 12H460 M0 63H460 M0 114H460 M0 165H460" stroke="var(--line)" stroke-dasharray="4 3"/><g transform="translate(0 12)"><path d="' +
        line +
        ' V153H0Z" fill="url(#glow)"/><path class="tracing" pathLength="1" d="' +
        line +
        '" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></g><g class="marker"><path stroke="currentColor" stroke-dasharray="4 3"/><circle r="10" fill="currentColor" opacity=".16"/><circle r="5.4" stroke="var(--bg)" stroke-width="2" fill="currentColor"/></g>';
      point();
    }
    $$('[data-series]').forEach(
      (b) =>
        (b.onclick = () => {
          total = b.dataset.series === 'all';
          setPressed('[data-series]', b);
          draw();
        }),
    );
    input.oninput = point;
    input.onpointermove = (e) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      const r = chart.getBoundingClientRect();
      input.value = Math.round(((e.clientX - r.left) / r.width) * end);
      point();
    };
    draw();
  }
  $$('[data-insight]').forEach((b) => {
    b.setAttribute('aria-haspopup', 'dialog');
    b.addEventListener('click', (e) => {
      if ((e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) && b.matches('a')) return;
      e.preventDefault();
      const type = b.dataset.insight,
        [title, content] = insights[type];
      display('<div class="kicker">DeepRead · 开源足迹</div><h2 id="popTitle">' + title + '</h2>' + content);
      if (type === 'downloads') plot();
      if (type === 'benchmark')
        $('#to-method').onclick = () => {
          pop.close();
          const method = $('[data-lab="method"]');
          method.click();
          method.focus({ preventScroll: true });
        };
    });
  });
  // Only animate once, leaving exact, screen-reader-friendly values in the document.
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          observer.unobserve(entry.target);
          entry.target.classList.add('arrived');
        });
      },
      { threshold: 0.22 },
    );
    $$('.metrics,.research-updates').forEach((el) => observer.observe(el));
    $$(pieces).forEach((el) => reveals.observe(el));
  }

  // Keep the overview, detail view and keyboard order in sync.
  const topics = $$('#questions .topic');
  function readTopic(index) {
    const topic = topics[index],
      title = topic.querySelector('button').textContent.trim();
    const nextIndex = (index + 1) % topics.length;
    const nextTitle = topics[nextIndex].querySelector('button').textContent.trim();
    const heading = document.createElement('div');
    heading.className = 'topic-head';
    const cover = topic.querySelector('img').cloneNode();
    cover.loading = 'eager';
    heading.append(cover);
    const text = document.createElement('div');
    text.innerHTML = '<div class="kicker">Research</div><h2 id="popTitle"></h2>';
    text.querySelector('h2').textContent = title;
    heading.append(text);
    const container = document.createElement('div');
    container.className = 'topic-view';
    container.append(
      heading,
      topic.querySelector('p').cloneNode(true),
      topic.querySelector('template').content.cloneNode(true),
    );
    const question = container.querySelector('p');
    question.removeAttribute('id');
    question.className = 'topic-question';
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'next-topic';
    next.innerHTML = '<span>下一个方向</span><strong></strong>';
    next.querySelector('strong').textContent = nextTitle;
    next.append(topic.querySelector('svg').cloneNode(true));
    next.onclick = () => readTopic(nextIndex);
    container.append(next);
    const evidence = container.querySelector('a');
    if (evidence.getAttribute('href').startsWith('#')) {
      evidence.onclick = () => {
        pop.close();
        if (evidence.hash === '#lab') $('[data-lab="runs"]').click();
      };
    }
    display(container);
  }
  topics.forEach((topic, i) => (topic.querySelector('button').onclick = () => readTopic(i)));

  function legacy() {
    const id = location.hash.slice(1),
      old = { examples: 'library', roadmap: 'research', join: 'community', quality: 'lab' };
    if (id === 'install') start();
    const dest = old[id] || (/^format-(paper|book|video|web|blog|code)$/.test(id) ? 'features' : null);
    if (dest) document.getElementById(dest).scrollIntoView();
  }
  legacy();
  window.addEventListener('hashchange', legacy);
  setTheme(document.documentElement.dataset.theme);
})();
