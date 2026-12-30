import type { BookRecord, ChapterContent, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson } from '../net/httpClient';

// 书格古籍善本馆藏采用 WordPress 自定义类型 portfolio，而非站点公告 posts。
const SHUGE_API = 'https://new.shuge.org/wp-json/wp/v2/portfolio';
const CTEXT_TITLES_URL = 'https://api.ctext.org/gettexttitles';
const CTEXT_TEXT_URL = 'https://api.ctext.org/gettext';
const CACHE_TTL_MS = 30 * 60 * 1000;

const WORD_CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/g;
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:'[A-Za-z]+)?/g;

// 常用古籍繁简字对照表（显式 "繁=简" 记号，避免错位并支持双向简繁检索与简体显示转换）。
const TRAD_SIMP_TOKENS = `
  論=论 語=语 紅=红 樓=楼 夢=梦 經=经 孫=孙 詩=诗 禮=礼 記=记 傳=传 漢=汉 書=书 資=资 鑑=鉴 鑒=鉴 莊=庄 韓=韩 戰=战 國=国
  說=说 選=选 離=离 騷=骚 辭=辞 爾=尔 學=学 義=义 藝=艺 樂=乐 醫=医 藥=药 農=农 歷=历 曆=历 錄=录 廣=广 韻=韵 類=类 輯=辑
  叢=丛 雜=杂 圖=图 畫=画 聲=声 觀=观 覽=览 聞=闻 見=见 問=问 對=对 節=节 編=编 續=续 補=补 註=注 釋=释 評=评 議=议 辯=辩
  談=谈 詞=词 賦=赋 贊=赞 銘=铭 頌=颂 紀=纪 譜=谱 統=统 華=华 齊=齐 魯=鲁 晉=晋 吳=吴 陳=陈 鄭=郑 衛=卫 劉=刘 張=张 趙=赵
  錢=钱 馬=马 龍=龙 鳳=凤 龜=龟 鳥=鸟 魚=鱼 蟲=虫 蘭=兰 蓮=莲 雲=云 風=风 電=电 氣=气 陰=阴 陽=阳 東=东 萬=万 億=亿 兩=两
  雙=双 無=无 為=为 與=与 從=从 眾=众 會=会 體=体 實=实 寶=宝 審=审 憲=宪 導=导 師=师 應=应 開=开 歸=归 當=当 後=后 復=复
  複=复 愛=爱 報=报 擇=择 據=据 數=数 斷=断 時=时 術=术 機=机 權=权 條=条 來=来 極=极 構=构 標=标 樣=样 檢=检 歡=欢 歲=岁
  殘=残 匯=汇 澤=泽 濟=济 點=点 煉=炼 獨=独 現=现 發=发 蓋=盖 盤=盘 盡=尽 禪=禅 種=种 稱=称 積=积 窮=穷 筆=笔 簡=简 係=系
  約=约 純=纯 綱=纲 納=纳 縱=纵 紛=纷 紙=纸 細=细 終=终 結=结 繪=绘 維=维 緣=缘 羅=罗 聖=圣 聯=联 聰=聪 職=职 聽=听 肅=肃
  勝=胜 脈=脉 腦=脑 臨=临 舉=举 舊=旧 興=兴 捨=舍 艦=舰 範=范 萊=莱 獲=获 瑩=莹 葉=叶 蘇=苏 蘋=苹 榮=荣 蔭=荫 蕩=荡 蕭=萧
  薩=萨 藍=蓝 處=处 號=号 虛=虚 雖=虽 蝕=蚀 蠻=蛮 衝=冲 錶=表 裝=装 裡=里 規=规 視=视 覺=觉 計=计 訂=订 認=认 討=讨 讓=让
  訓=训 訊=讯 講=讲 諱=讳 謳=讴 訝=讶 訥=讷 許=许 訛=讹 訟=讼 諷=讽 設=设 訪=访 訣=诀 證=证 詛=诅 識=识 詐=诈 訴=诉 診=诊
  詔=诏 譯=译 詒=诒 誠=诚 話=话 誕=诞 詭=诡 詢=询 詳=详 誤=误 誦=诵 請=请 諸=诸 諾=诺 讀=读 課=课 誰=谁 調=调 諒=谅 誼=谊
  謀=谋 諜=谍 謊=谎 諧=谐 謂=谓 諺=谚 謎=谜 謝=谢 謠=谣 謙=谦 謹=谨 譚=谭 穀=谷 貝=贝 貞=贞 負=负 貢=贡 財=财 責=责 賢=贤
  敗=败 賬=账 貨=货 質=质 貪=贪 貧=贫 貶=贬 購=购 貫=贯 賤=贱 貼=贴 貴=贵 貸=贷 貿=贸 費=费 賀=贺 賊=贼 賞=赏 賜=赐 賠=赔
  賴=赖 贈=赠 贏=赢 趕=赶 趨=趋 躍=跃 踐=践 蹤=踪 車=车 軌=轨 軒=轩 轉=转 輪=轮 軟=软 輕=轻 載=载 較=较 輔=辅 輛=辆 輩=辈
  輝=辉 輸=输 邊=边 遼=辽 達=达 遷=迁 過=过 邁=迈 運=运 還=还 這=这 進=进 遠=远 違=违 連=连 遲=迟 跡=迹 適=适 遜=逊 遞=递
  邏=逻 遺=遗 遙=遥 鄧=邓 鄰=邻 鬱=郁 針=针 釘=钉 鍾=钟 鐘=钟 鋼=钢 欽=钦 鈞=钧 鐵=铁 銀=银 鑄=铸 鋪=铺 鏈=链 銷=销 鎖=锁
  鋒=锋 錯=错 錦=锦 錫=锡 鍵=键 鎮=镇 鏡=镜 長=长 門=门 閃=闪 閉=闭 閒=闲 間=间 悶=闷 閘=闸 鬧=闹 閩=闽 閣=阁 閥=阀 閱=阅
  闊=阔 隊=队 陣=阵 階=阶 際=际 陸=陆 險=险 隨=随 隱=隐 隸=隶 難=难 霧=雾 靈=灵 靜=静 韋=韦 頁=页 頂=顶 項=项 順=顺 須=须
  頑=顽 顧=顾 頓=顿 頒=颁 預=预 領=领 頗=颇 題=题 顏=颜 願=愿 顛=颠 飄=飘 飛=飞 飲=饮 飯=饭 飾=饰 飽=饱 餅=饼 館=馆 馭=驭
  馳=驰 驅=驱 駁=驳 駐=驻 駝=驼 駕=驾 驗=验 騎=骑 騙=骗 驟=骤 鬢=鬓 鮮=鲜 雞=鸡 鳴=鸣 鷗=鸥 鴉=鸦 鴨=鸭 鴻=鸿 鴿=鸽 鵝=鹅
  鵲=鹊 鵬=鹏 鶴=鹤 鷹=鹰 齋=斋 齒=齿 齡=龄 侖=仑 倉=仓 儀=仪 們=们 價=价 倫=伦 偉=伟 側=侧 偵=侦 偽=伪 傑=杰 備=备 傷=伤
  傾=倾 僅=仅 僑=侨 僕=仆 兒=儿 黨=党 養=养 獸=兽 內=内 岡=冈 冊=册 寫=写 軍=军 塚=冢 馮=冯 沖=冲 決=决 況=况 凍=冻 淨=净
  淒=凄 準=准 涼=凉 減=减 幾=几 憑=凭 凱=凯 擊=击 鑿=凿 劃=划 則=则 剛=刚 創=创 刪=删 別=别 製=制 劑=剂 劍=剑 劇=剧 勸=劝
  辦=办 務=务 動=动 勵=励 勁=劲 勞=劳 勢=势 勳=勋 區=区 協=协 單=单 賣=卖 盧=卢 卻=却 廠=厂 廳=厅 厲=厉 壓=压 厭=厌 廁=厕
  廂=厢 廈=厦 廚=厨 縣=县 參=参 變=变 敘=叙 疊=叠 嘆=叹 歎=叹 籲=吁 嚇=吓 呂=吕 嗎=吗 員=员 嗚=呜 詠=咏 響=响 啞=哑 啟=启
  嘯=啸 噴=喷 囑=嘱 嚴=严 圓=圆 場=场 壞=坏 塊=块 堅=坚 壇=坛 壩=坝 墳=坟 墜=坠 壘=垒 墾=垦 墊=垫 壯=壮 殼=壳 壺=壶 夠=够
  夥=伙 頭=头 誇=夸 夾=夹 奪=夺 奮=奋 獎=奖 奧=奥 妝=妆 婦=妇 媽=妈 婁=娄 嬌=娇 娛=娱 嬰=婴 寧=宁 寵=宠 寬=宽 賓=宾 寢=寝
  尋=寻 壽=寿 將=将 塵=尘 堯=尧 屍=尸 層=层 屆=届 屬=属 屢=屡 豈=岂 崗=岗 島=岛 嶺=岭 嶽=岳 峽=峡 嶄=崭 巔=巅 鞏=巩 幣=币
  帥=帅 帳=帐 簾=帘 幟=帜 帶=带 幫=帮 幹=干 並=并 慶=庆 廬=庐 庫=库 廟=庙 龐=庞 廢=废 棄=弃 彌=弥 彎=弯 彈=弹 強=强 徹=彻
  徵=征 徑=径 禦=御 憶=忆 憂=忧 懷=怀 態=态 慫=怂 憐=怜 總=总 戀=恋 懇=恳 惡=恶 惱=恼 懸=悬 驚=惊 懼=惧 慘=惨 懲=惩 憊=惫
  慚=惭 慣=惯 憤=愤 懾=慑 戲=戏 撲=扑 執=执 擴=扩 掃=扫 揚=扬 擾=扰 撫=抚 拋=抛 擬=拟 攏=拢 揀=拣 擁=拥 攔=拦 擰=拧 撥=拨
  摯=挚 攣=挛 擋=挡 掙=挣 擠=挤 揮=挥 損=损 搖=摇 攤=摊 攝=摄 擺=摆 攜=携 攢=攒 敵=敌 斂=敛 殲=歼 殯=殡 毆=殴 毀=毁 畢=毕
  氈=毡 氫=氢 湯=汤 溝=沟 沒=没 滄=沧 滬=沪 淺=浅 灑=洒 測=测 渾=浑 濃=浓 塗=涂 湧=涌 濤=涛 潤=润 漲=涨 澀=涩 淵=渊 漸=渐
  漁=渔 滲=渗 溫=温 灣=湾 濕=湿 潰=溃 滾=滚 滿=满 濾=滤 濫=滥 濱=滨 灘=滩 潛=潜 瀕=濒 燈=灯 燦=灿 爐=炉 燭=烛 煙=烟 煩=烦
  燒=烧 熱=热 煥=焕 爺=爷 牘=牍 牽=牵 犧=牺 獅=狮 獄=狱 獵=猎 貓=猫 獻=献 猶=犹 環=环 瓊=琼 產=产 畝=亩 療=疗 癡=痴 皺=皱
  鹽=盐 監=监 盜=盗 睜=睁 瞞=瞒 矚=嘱 矯=矫 礦=矿 碼=码 磚=砖 碩=硕 確=确 稅=税 穩=稳 竊=窃 窯=窑 竄=窜 窩=窝 窺=窥 競=竞
  筍=笋 篩=筛 籌=筹 簽=签 築=筑 籃=篮 糧=粮 爲=为 顔=颜 郷=乡 嶼=屿 餘=余 衹=只 隻=只 祇=只 彆=别 礙=碍 磯=矶 繫=系 纔=才
  籤=签 箋=笺 篋=箧 粧=妆 緘=缄 縷=缕 繞=绕 繼=继 罷=罢 羈=羁 習=习 脅=胁 腸=肠 腳=脚 膽=胆 膠=胶 臟=脏 臥=卧 艱=艰 芻=刍
  苧=苎 莖=茎 葦=苇 蒔=莳 蔥=葱 蕪=芜 薑=姜 薊=蓟 虜=虏 蟻=蚁 蠔=蚝 蠟=蜡 袞=衮 裊=袅 襯=衬 襲=袭 覓=觅 觴=觞 詫=诧 該=该
  誡=诫 諫=谏 賺=赚 賽=赛 贖=赎 踴=踊 輒=辄 輓=挽 轄=辖 遊=游 釣=钓 鍛=锻 閑=闲 閔=闵 關=关 陜=陕 頃=顷 額=额 鬆=松 鹹=咸
  麗=丽 鄉=乡 鳩=鸠 鵑=鹃 鷺=鹭 鳶=鸢 麼=么 麽=么 黃=黄 凜=凛 剎=刹 剝=剥 剷=铲 劊=刽 勛=勋 勻=匀 喪=丧 喬=乔 嘗=尝 嚐=尝
  嚮=向 圍=围 園=园 墮=堕 姦=奸 嫻=娴 宮=宫 丟=丢 亂=乱 佔=占 併=并 俠=侠 倖=幸 傘=伞 傭=佣 債=债 儉=俭 儘=尽 優=优 儲=储
  償=偿 兌=兑 兗=兖 滅=灭 潔=洁 濁=浊 瀾=澜 爭=争 牆=墙 狀=状 狹=狭 異=异 瘋=疯 瞭=了 禍=祸 紮=扎 紳=绅 組=组 絕=绝 絞=绞
  絲=丝 綠=绿 網=网 緊=紧 織=织 繩=绳 繭=茧 繳=缴 纏=缠 罰=罚 羨=羡 聾=聋 臉=脸 臺=台 艷=艳 荊=荆 蘊=蕴 虧=亏 蜆=蚬 蜨=蝶
  螢=萤 裏=里 線=线 綫=线 繡=绣 繽=缤 繹=绎 罵=骂 翹=翘 聳=耸 蠱=蛊 褲=裤 褻=亵 襪=袜 觸=触 於=于 鬥=斗 鬍=胡 鬚=须
  軾=轼 彥=彦 餚=肴 麵=面 鹼=碱 颱=台 檯=台 薹=台 巒=峦 崑=昆 崙=仑 陝=陕 疇=畴 輿=舆 輻=辐 轂=毂 轅=辕 轆=辘 轟=轰 辮=辫
  週=周 逕=径 邇=迩 鄒=邹 鄔=邬 鄴=邺 釀=酿 釁=衅 釃=酾 醜=丑 醬=酱 釗=钊 釧=钏 釵=钗 鈣=钙 鈍=钝 鈔=钞 鈕=钮 鈴=铃 鈑=钣
  鉑=铂 鉢=钵 鉤=钩 鉗=钳 鉛=铅 鉚=铆 銅=铜 銖=铢 銜=衔 銬=铐 銱=铞 鋰=锂 鋸=锯 錐=锥 錨=锚 錮=锢 鎊=镑 鐮=镰 鐸=铎 閂=闩
  閏=闰 閡=阂 閶=阊 閹=阉 閻=阎 闆=板 闇=暗 闥=闼 隴=陇 雋=隽 靂=雳 韜=韬 頸=颈 頻=频 顯=显 顱=颅 飢=饥 飼=饲 餓=饿 餾=馏
  駒=驹 駭=骇 驊=骅 驛=驿 鯨=鲸 鯉=鲤 鯛=鲷 鯊=鲨 鰻=鳗 鱈=鳕 鱗=鳞 麥=麦 鼴=鼹 紇=纥 歳=岁
`;

const TRAD_TO_SIMP = new Map<string, string>();
for (const token of TRAD_SIMP_TOKENS.split(/\s+/)) {
  if (!token) continue;
  const eq = token.indexOf('=');
  if (eq === 1 && token.length === 3) {
    TRAD_TO_SIMP.set(token[0], token[2]);
  }
}

export function normalizeChineseQuery(value: string): string {
  const nfkc = value.normalize('NFKC').toLowerCase();
  let mapped = '';
  for (const ch of nfkc) {
    mapped += TRAD_TO_SIMP.get(ch) ?? ch;
  }
  return mapped.replace(/[^\p{L}\p{N}]/gu, '');
}

/** Convert Traditional Chinese characters to Simplified for display text/titles (idempotent on Simplified input). */
export function toSimplifiedChinese(value: string): string {
  const nfkc = value.normalize('NFC');
  let out = '';
  for (const ch of nfkc) out += TRAD_TO_SIMP.get(ch) ?? ch;
  return out;
}

function safeCodePoint(n: number): string {
  try {
    return String.fromCodePoint(n);
  } catch {
    return '';
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(Number(dec)))
    .replace(/&amp;/gi, '&');
}

function stripHtml(html: unknown): string {
  if (typeof html !== 'string') return '';
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function countWords(text: string): number {
  const cjk = text.match(WORD_CJK_RE)?.length ?? 0;
  const latin = text.replace(WORD_CJK_RE, ' ').match(LATIN_WORD_RE)?.length ?? 0;
  return cjk + latin;
}

/* ------------------------------------------------------------------ */
/* 书格 Shuge (WordPress portfolio 古籍善本馆藏)                       */
/* ------------------------------------------------------------------ */

function extractShugePdf(content: string): string | undefined {
  if (!content) return undefined;
  const re = /https?:\/\/[^\s"'<>]+?\.pdf(?:\?[^\s"'<>]*)?/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const url = match[0];
    if (!url.startsWith('https://')) continue;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host === 'shuge.org' || host.endsWith('.shuge.org')) return url;
    } catch {
      /* 忽略非法 URL */
    }
  }
  return undefined;
}

export function parseShugePosts(posts: unknown): BookRecord[] {
  if (!Array.isArray(posts)) return [];
  const books: BookRecord[] = [];
  for (const post of posts) {
    if (!post || typeof post !== 'object') continue;
    const p = post as Record<string, any>;
    const title = stripHtml(p.title?.rendered);
    if (!title) continue;

    const sourceId = String(p.id ?? p.slug ?? title);
    const id = `shuge:${sourceId}`;
    const link = typeof p.link === 'string' && p.link ? p.link : 'https://new.shuge.org/';
    const description = stripHtml(p.excerpt?.rendered) || undefined;

    let coverUrl: string | undefined;
    const media = p._embedded?.['wp:featuredmedia'];
    const sourceUrl = Array.isArray(media) ? media[0]?.source_url : undefined;
    if (typeof sourceUrl === 'string' && sourceUrl.startsWith('https://')) coverUrl = sourceUrl;

    let authors: string[] = [];
    const embeddedAuthors = p._embedded?.author;
    if (Array.isArray(embeddedAuthors)) {
      authors = embeddedAuthors
        .map((a: any) => (typeof a?.name === 'string' ? a.name.trim() : ''))
        .filter(Boolean);
    }

    const content = typeof p.content?.rendered === 'string' ? p.content.rendered : '';
    const pdfUrl = extractShugePdf(content);

    books.push({
      id,
      source: 'shuge',
      sourceId,
      title,
      authors,
      language: 'zh',
      description,
      coverUrl,
      coverAccent: pickCoverAccent(id),
      formats: pdfUrl ? { pdf: pdfUrl } : {},
      copyright: {
        tier: 'public_domain',
        readableInApp: Boolean(pdfUrl),
        licenseName: 'Public Domain / 公版古籍',
        label: '古籍影像',
        attributionUrl: link,
        notice: pdfUrl
          ? '书格公版古籍影像 PDF，可应用内阅读。'
          : '书格公版古籍善本页面（下载多采用 s.shuge.org 短链），请点击前往官方页面浏览与获取。',
      },
    });
  }
  return books;
}

export async function searchShuge(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, Math.min(query.limitPerSource ?? 20, 100));
  const url = `${SHUGE_API}?search=${encodeURIComponent(q)}&per_page=${limit}&_embed`;
  const data = await fetchJson<unknown>(url, { signal, timeoutMs: query.timeoutMs ?? 9000 });
  return parseShugePosts(data).slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* 中国哲学书电子化计划 CText                                          */
/* ------------------------------------------------------------------ */

let ctextTitlesCache: { data: unknown; expires: number } | null = null;

async function loadCtextTitles(signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
  if (ctextTitlesCache && ctextTitlesCache.expires > Date.now()) return ctextTitlesCache.data;
  const data = await fetchJson<unknown>(CTEXT_TITLES_URL, {
    signal,
    timeoutMs: timeoutMs ?? 12000,
    cache: false,
  });
  ctextTitlesCache = { data, expires: Date.now() + CACHE_TTL_MS };
  return data;
}

function ctextOfficialUrl(urn: string): string {
  return `https://ctext.org/${urn.replace(/^ctp:/, '')}`;
}

export function filterCtextTitles(data: unknown, query: string, limit = 20): BookRecord[] {
  const raw = Array.isArray(data) ? data : (data as Record<string, any>)?.books;
  if (!Array.isArray(raw)) return [];
  const q = normalizeChineseQuery(query ?? '');
  if (!q) return [];

  const scored: Array<{ book: BookRecord; score: number }> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, any>;
    const title = typeof e.title === 'string' ? e.title.trim() : '';
    const urn = typeof e.urn === 'string' ? e.urn.trim() : '';
    if (!title || !urn) continue;
    const norm = normalizeChineseQuery(title);
    if (!norm) continue;
    if (!norm.includes(q) && !q.includes(norm)) continue;
    const score = norm === q ? 3 : norm.startsWith(q) ? 2 : 1;
    const id = `ctext:${urn}`;
    const officialUrl = ctextOfficialUrl(urn);
    scored.push({
      score,
      book: {
        id,
        source: 'ctext',
        sourceId: urn,
        title,
        authors: [],
        language: 'zh',
        coverAccent: pickCoverAccent(id),
        ctextUrn: urn,
        formats: {},
        copyright: {
          tier: 'public_domain',
          // api.ctext.org/gettext 未登记 API Key / IP 时返回 ERR_REQUIRES_AUTHENTICATION，
          // 故如实标为官网直达阅览，不让用户点开报错。
          readableInApp: false,
          licenseName: 'Public Domain / CText',
          label: '官网阅览',
          attributionUrl: officialUrl,
          notice: '中国哲学书电子化计划（CText）公版古籍目录；全文接口需官方登记授权，点击直接打开 ctext.org 官网页面免费阅读。',
        },
      },
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, limit)).map((item) => item.book);
}

export async function searchCtext(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, query.limitPerSource ?? 20);
  const data = await loadCtextTitles(signal, query.timeoutMs);
  return filterCtextTitles(data, q, limit);
}

function resolveCtextUrn(book: BookRecord): string {
  if (book.ctextUrn) return book.ctextUrn;
  if (book.sourceId && book.sourceId.startsWith('ctp:')) return book.sourceId;
  if (book.id.startsWith('ctext:')) {
    const rest = book.id.slice('ctext:'.length);
    if (rest.startsWith('ctp:')) return rest;
  }
  return '';
}

interface CtextLeaf {
  title: string;
  lines: string[];
}

function collectCtextLeaves(node: unknown, out: CtextLeaf[], fallbackTitle: string): void {
  if (!node || typeof node !== 'object') return;
  const n = node as Record<string, any>;
  const subsections = n.subsections;
  if (Array.isArray(subsections) && subsections.length > 0) {
    for (const sub of subsections) collectCtextLeaves(sub, out, fallbackTitle);
    return;
  }
  const fulltext = n.fulltext;
  let lines: string[] = [];
  if (Array.isArray(fulltext)) lines = fulltext.filter((x): x is string => typeof x === 'string');
  else if (typeof fulltext === 'string') lines = fulltext.split(/\r?\n/);
  lines = lines.map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return;
  const title = typeof n.title === 'string' && n.title.trim() ? n.title.trim() : fallbackTitle;
  out.push({ title, lines });
}

export async function fetchCtextChapters(book: BookRecord, signal?: AbortSignal): Promise<ChapterContent[]> {
  const urn = resolveCtextUrn(book);
  if (!urn) throw new Error('缺少 CText 书籍 URN');
  const url = `${CTEXT_TEXT_URL}?urn=${encodeURIComponent(urn)}`;
  const data = await fetchJson<Record<string, any>>(url, { signal });
  if (data && data.error) {
    throw new Error('CText 全文接口需登记 API 授权，请前往 ctext.org 官网页面阅读');
  }
  const leaves: CtextLeaf[] = [];
  collectCtextLeaves(data, leaves, book.title);
  if (leaves.length === 0) throw new Error('未能从 CText 解析出章节内容');
  return leaves.map((leaf, index) => {
    const html = leaf.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n');
    const plainText = leaf.lines.join('\n');
    return {
      id: `${book.id}:${index}`,
      title: leaf.title,
      html,
      plainText,
      wordCount: countWords(plainText),
      index,
    };
  });
}
