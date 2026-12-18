import { copy, htmlLang, tr, type Locale } from './i18n';
import type { DirectoryView } from './routes';

const limits = { zh: [70, 120], 'zh-hant': [70, 120], en: [135, 165], ja: [70, 130] } as const;
const size = (text: string) => Array.from(text).length;
const normalize = (text?: string | null) => text?.replace(/\s+/gu, ' ').trim() ?? '';

function excerpt(locale: Locale, text: string, limit: number) {
  if (size(text) <= limit) return text;
  if (limit < 6) return '';
  const clipped = Array.from(text)
    .slice(0, limit - 1)
    .join('');
  const boundary = locale === 'en' ? clipped.lastIndexOf(' ') : -1;
  const phrase = boundary >= limit * 0.65 ? clipped.slice(0, boundary) : clipped;
  return phrase.replace(/[\s,.;:、。！？…]+$/u, '') + '…';
}

export function summaryExcerpt(locale: Locale, text: string, limit: number) {
  if (limit < 6) return '';
  if (size(text) <= limit) return text;
  const clipped = Array.from(text).slice(0, limit).join('');
  const sentence = clipped.match(/^.*(?:[!?。！？]|\.(?=\s))/u)?.[0];
  return sentence && size(sentence) >= limit * 0.6 ? sentence : excerpt(locale, text, limit);
}

function describe(
  locale: Locale,
  heading: string,
  detail: string | null | undefined,
  ending: string,
  fullEnding: string,
) {
  const [minimum, maximum] = limits[locale];
  const separator = locale === 'en' ? ' ' : '';
  const join = (...parts: string[]) => parts.filter(Boolean).join(separator);
  const terminal = locale === 'en' ? '.' : '。';
  const clean = normalize(detail);
  const text = clean === heading || `${clean}${terminal}` === heading || clean === ending ? '' : clean;
  const withEnding = (tail: string) => {
    const remaining = maximum - size(join(heading, tail)) - separator.length;
    const snippet = summaryExcerpt(locale, text, remaining - (/[.!?。！？…]$/u.test(text) ? 0 : 1));
    const sentence = snippet && (/[.!?。！？…]$/u.test(snippet) ? snippet : snippet + terminal);
    return join(heading, sentence, tail);
  };
  const compact = withEnding(ending);
  return size(compact) >= minimum ? compact : withEnding(fullEnding);
}

const number = (locale: Locale, total: number) => new Intl.NumberFormat(htmlLang[locale]).format(total);
const counted = (locale: Locale, total: number | undefined, labels: [string, string, string, string]): string => {
  const [zh, en, plural, ja] = labels;
  return total === undefined
    ? copy(locale, [zh.slice(1).trimStart(), plural, ja.replace(/^[件人作]の/u, '')])
    : copy(locale, [
        `${number(locale, total)} ${zh}`,
        `${number(locale, total)} ${total === 1 ? en : plural}`,
        `${number(locale, total)}${ja}`,
      ]);
};

export function directorySeoDescription(locale: Locale, view: DirectoryView, total?: number) {
  const site = tr(locale, 'site');
  const entries = {
    characters: () => {
      const count = counted(locale, total, ['位 AI 娘角色', 'AI-girl character', 'AI-girl characters', '人のAI娘']);
      return copy(locale, [
        `在${site}浏览${total === undefined ? '' : ' '}${count}的档案，查看别名和作品数量。按角色查找表情包、插画、设定图与漫画，在作品详情下载高清原图，核对原始出处、作者署名和使用许可。`,
        `Explore ${count} on ${site}. Find aliases, stickers, fan art, character sheets and comics. Download originals and check credits and licenses.`,
        `${site}で${count}のプロフィールを閲覧できます。別名と作品数を調べ、スタンプ、イラスト、設定画、漫画を探せます。作品詳細から原画を入手し、出典、作者名、利用許諾を確認できます。`,
      ]);
    },
    topics: () => {
      const count = counted(locale, total, ['个主题合集', 'collection', 'collections', '件の特集']);
      return copy(locale, [
        `${site}整理了${total === undefined ? '社区' : ' '}${count}，另有猫鲸作者作品集、历史专题与二创导览。打开合集可按收录顺序浏览作品、下载原图或 ZIP，并在作品详情核对出处、署名与授权。`,
        `Browse ${count} and fan-art guides on ${site}, including Maojing’s work. Find original images, source links, credits and licenses on work pages.`,
        `${site}の${count}や二次創作ガイドから、猫鯨の作品集、テーマ別の作品、過去の特集を探せます。作品詳細で出典と利用許諾を確認し、原画や特集のZIPをダウンロードできます。`,
      ]);
    },
    serials: () => {
      const count = counted(locale, total, [
        '部 AI 娘连载漫画',
        'AI-girl comic series',
        'AI-girl comic series',
        '作のAI娘の連載漫画',
      ]);
      return copy(locale, [
        `在${site}浏览${total === undefined ? '' : ' '}${count}，查看封面、作者和简介，按原稿页码在线阅读。阅读器支持跳转到指定页，已收录页面可下载原图，并可核对作品出处与署名。`,
        `Browse ${count} on ${site}. See the covers and creators, read by original page number, and find original images and source details.`,
        `${site}で${count}を探せます。表紙や作者、あらすじを確認し、原稿のページ番号順にオンラインで読めます。公開済みのページから原画を入手し、出典とクレジットも確認できます。`,
      ]);
    },
    videos: () => {
      const count = counted(locale, total, [
        '条 B 站二创视频',
        'Bilibili fan video',
        'Bilibili fan videos',
        '件のBilibili二次創作動画',
      ]);
      return copy(locale, [
        `在${site}浏览${total === undefined ? '' : ' '}${count}，查看 AI 娘相关视频的封面、简介和作者信息。可进入创作者档案继续浏览，也可打开哔哩哔哩原始投稿观看完整视频。`,
        `Browse ${count} about AI girls on ${site}. Preview covers and descriptions, explore creator profiles, and watch the original uploads.`,
        `${site}でAI娘の${count}を探せます。サムネイルや紹介文、投稿者を確認し、作者のプロフィールから関連動画を探したり、Bilibiliで元の投稿を視聴したりできます。`,
      ]);
    },
  };
  return entries[view]();
}

interface WorkSeoHeading {
  name: string;
  character?: string;
  kind: string;
}

function workSeoText(value?: string) {
  return normalize(value).replace(/[.!?。！？…](?:\s*[.!?。！？…])+/gu, (punctuation) =>
    punctuation.includes('…') || /^\.{3,}$/u.test(punctuation) ? '…' : punctuation[0]!,
  );
}

export function workSeoTitle(locale: Locale, { name, character, kind }: WorkSeoHeading, qualifiers: readonly string[]) {
  const maximum = 60;
  const role = excerpt(locale, normalize(character), 18);
  const subject = role ? copy(locale, [`${role}${kind}`, `${role} ${kind}`, `${role}の${kind}`]) : kind;
  const suffix = ` | ${tr(locale, 'site')}`;
  const title = excerpt(locale, workSeoText(name), maximum - size(` · ${subject}${suffix}`));
  const heading = `${title} · ${subject}`;
  const remaining = maximum - size(heading + suffix + ' - ');
  const lower = (heading + suffix).toLowerCase();
  for (const value of qualifiers) {
    const qualifier = workSeoText(value);
    if (qualifier && size(qualifier) <= remaining && !lower.includes(qualifier.toLowerCase()))
      return `${heading} - ${qualifier}${suffix}`;
  }
  return heading + suffix;
}

export function workSeoDescription(locale: Locale, { name, character, kind }: WorkSeoHeading, detail?: string) {
  const site = tr(locale, 'site');
  const title = excerpt(locale, workSeoText(name), 30);
  const role = excerpt(locale, normalize(character), 16);
  const heading = copy(locale, [
    `《${title}》是${role ? `有${role}登场的` : '一件'}${kind}。`,
    `“${title}” is a ${kind}${role ? ` featuring ${role}` : ''}.`,
    `${role ? `${role}の` : ''}${kind}「${title}」を収録しています。`,
  ]);
  const ending = copy(locale, [
    `在${site}下载原图，查看作品出处和使用许可。`,
    `Download the original and check its source and license on ${site}.`,
    `${site}で原画をダウンロードし、出典と利用許諾を確認できます。`,
  ]);
  const credits = copy(locale, [
    '作品页也记录作者署名。',
    ' Creator credit is listed.',
    '作品ページには作者名も掲載しています。',
  ]);
  const related = copy(locale, [
    '打开作品页可以分享这件作品的链接，也可以浏览同一图库中的其他二创。',
    ' Explore more in the gallery.',
    'アーカイブでは関連する作品も閲覧できます。',
  ]);
  const extended = ending + credits;
  const fullEnding = size(heading + extended) >= limits[locale][0] ? extended : extended + related;
  const summary = workSeoText(detail);
  return describe(locale, heading, summary === workSeoText(name) ? undefined : summary, ending, fullEnding);
}

export function characterCategorySeoDescription(
  locale: Locale,
  title: string,
  categoryLabel: string,
  total?: number,
  alias?: string,
  intro?: string,
) {
  const site = tr(locale, 'site');
  const name = excerpt(locale, normalize(title), 35);
  const category = excerpt(locale, normalize(categoryLabel), 20);
  const count = counted(locale, total, ['件作品', 'work', 'works', '件の作品']);
  const heading = copy(locale, [
    `${site}的${name}「${category}」档案${total === undefined ? '。' : `收录 ${count}。`}`,
    `Browse ${count} in ${name} · ${category} on ${site}.`,
    `${site}の${name}「${category}」アーカイブ${total === undefined ? '。' : `には${count}があります。`}`,
  ]);
  const detail = alias
    ? copy(locale, [
        `${name}也常被称为${alias}。`,
        `${name} is also known as ${alias}.`,
        `${name}の別名は${alias}です。`,
      ])
    : intro;
  const ending = copy(locale, [
    '进入作品详情可查看原图、出处、作者署名和使用许可。',
    'See originals, sources, credits and licenses.',
    '作品詳細では、原画、出典、作者名、利用許諾を確認できます。',
  ]);
  return describe(
    locale,
    heading,
    detail,
    ending,
    copy(locale, [
      `${ending}想看同一角色的其他类型作品，可返回角色档案。`,
      `${ending} The character archive lists other types of fan art.`,
      `${ending}キャラクターのプロフィールには、ほかの種類の作品も掲載しています。`,
    ]),
  );
}

export function gallerySeoDescription(locale: Locale, title: string, total?: number, category = false) {
  const site = tr(locale, 'site');
  const count = counted(locale, total, ['件作品', 'work', 'works', '件の作品']);
  return copy(locale, [
    `在${site}的「${title}」浏览${total === undefined ? 'AI 娘二创' : ` ${count}`}，可按角色筛选，打开作品详情查看高清图片或下载原图。作品页面还记录原始出处、作者署名与使用许可，便于分享时核对。`,
    `Browse ${count} in ${site}’s ${title}${category ? ' category' : ''}. Filter by character, view or download full-size originals, and check sources, credits and licenses.`,
    `${site}の「${title}」で${total === undefined ? 'AI娘の二次創作' : count}を閲覧できます。キャラクターで絞り込み、各作品の高画質画像を見たり原画を保存したりできます。出典、作者名、利用許諾も確認できます。`,
  ]);
}

export function creatorsSeoDescription(locale: Locale, total?: number) {
  const site = tr(locale, 'site');
  const count = counted(locale, total, ['位社区创作者', 'community creator', 'community creators', '人のクリエイター']);
  return copy(locale, [
    `在${site}浏览${total === undefined ? '' : ' '}${count}的档案，查看作者简介与主页，并按作者查找图片作品、主题合集、连载漫画和二创视频。作品详情提供原图下载、来源链接及授权记录。`,
    `Browse ${count} on ${site}. Explore their art, collections, serial comics and videos, with original images and source links on work pages.`,
    `${site}で${count}のプロフィールを閲覧できます。作者ごとに画像、作品集、連載漫画、二次創作動画を探し、作品詳細で原画、出典リンク、利用許諾を確認できます。`,
  ]);
}

type CreatorCounts = { works?: number; collections?: number; serials?: number; videos?: number };

export function creatorSeoDescription(locale: Locale, name: string, intro: string | undefined, counts: CreatorCounts) {
  const site = tr(locale, 'site');
  const title = excerpt(locale, normalize(name), 36) || tr(locale, 'creator');
  const { works, collections, serials, videos } = counts;
  const countLabels = [
    works && counted(locale, works, ['件图片作品', 'image', 'images', '件の画像']),
    collections && counted(locale, collections, ['个合集', 'collection', 'collections', '件の作品集']),
    serials && counted(locale, serials, ['部连载', 'serial comic', 'serial comics', '作の連載漫画']),
    videos && counted(locale, videos, ['条视频', 'video', 'videos', '件の動画']),
  ].filter((entry): entry is string => typeof entry === 'string');
  const entries = locale === 'en' ? new Intl.ListFormat('en').format(countLabels) : countLabels.join('、');
  const heading = entries
    ? copy(locale, [
        `在${site}查看${title}的创作者档案，收录 ${entries}。`,
        `${title} on ${site} has ${entries}.`,
        `${site}の${title}のプロフィールには${entries}を収録しています。`,
      ])
    : copy(locale, [
        `${title}的创作者档案收录于${site}。`,
        `Explore ${title}’s creator profile on ${site}.`,
        `${site}で${title}のクリエイタープロフィールを閲覧できます。`,
      ]);
  const hasImages = Boolean(works || collections || serials);
  const compact = hasImages
    ? copy(locale, [
        '在作品详情下载原图，查看出处、署名与授权。',
        'Find original images, sources, credits and licenses.',
        '作品詳細で原画、出典、作者名、利用許諾を確認できます。',
      ])
    : copy(locale, [
        '浏览作者主页与已收录内容，核对原始投稿的出处和署名。',
        'Find the creator’s channels and source links for archived entries.',
        '作者の活動先や収録作品を探し、元の投稿で出典とクレジットを確認できます。',
      ]);
  const full = hasImages
    ? copy(locale, [
        serials
          ? '可进入作品详情或连载阅读器查看高清图片、下载原图，并核对每件作品记录的出处、作者署名与使用许可。'
          : '从档案打开各件作品的详情，查看高清图片并下载原图，也可核对作品的原始出处、作者署名与使用许可。',
        'View or download full-size originals and check their sources, credits and licenses on work pages.',
        '作品一覧から気になる作品を開き、高画質画像を見たり原画をダウンロードしたりできます。作品ごとの出典、作者名、利用許諾も確認できます。',
      ])
    : videos
      ? copy(locale, [
          '查看作者公开的活动主页，也可从作品条目前往原始投稿核对出处与署名。收录的视频可通过哔哩哔哩的原投稿链接观看。',
          'Browse archived AI-girl fan videos and creator links, then watch the original uploads on Bilibili.',
          '作者の活動先を探し、収録された作品とクレジットを確認できます。動画は作品欄からBilibiliの元の投稿を開いて視聴できます。',
        ])
      : copy(locale, [
          '可从档案了解这位社区作者，查看已登记的公开主页。若有收录作品，可在条目内找到原始投稿链接、出处与署名记录。',
          'Find public creator links and check original sources and credits for any works in the archive.',
          'コミュニティで活動する作者のプロフィールです。登録された活動先をたどり、収録されている作品があれば元の投稿先とクレジットを確認できます。',
        ]);
  return describe(locale, heading, normalize(intro) === normalize(name) ? undefined : intro, compact, full);
}

type TopicSeo = {
  name: string;
  summary?: string;
  author?: string;
  total?: number;
  readerPage?: number;
  serial?: boolean;
  zip?: boolean;
  missing?: boolean;
  guide?: boolean;
};

export function topicSeoDescription(
  locale: Locale,
  { name, summary, author, total, readerPage, serial, zip, missing, guide }: TopicSeo,
) {
  const site = tr(locale, 'site');
  const title =
    excerpt(locale, normalize(name), 42) || copy(locale, ['AI 娘二创', 'AI-girl fan art', 'AI娘の二次創作']);
  const by = excerpt(locale, normalize(author), 18);
  if (readerPage !== undefined) {
    const heading = copy(locale, [
      `《${title}》原稿第 ${readerPage} 页${total ? `，共 ${total} 页` : ''}。`,
      `${title}, page ${readerPage}${total ? ` of ${total}` : ''}.`,
      `『${title}』の原稿${readerPage}ページ目${total ? `（全${total}ページ）` : ''}。`,
    ]);
    const compact = missing
      ? copy(locale, [
          `本页尚未收录，可在${site}按原稿页码在线阅读其他已收录页面，查看原图与出处。`,
          `This page is missing. Read available pages and check original images and sources on ${site}.`,
          `このページは未収録です。${site}で公開中のページを閲覧し、原画と出典を確認できます。`,
        ])
      : copy(locale, [
          `在${site}在线阅读本页，可下载原图并查看作品出处与署名。`,
          `Read online at ${site}. Get the original image, source and credits.`,
          `${site}でこのページを読み、原画のダウンロードや出典とクレジットの確認ができます。`,
        ]);
    return describe(
      locale,
      heading,
      normalize(summary) === normalize(name) ? undefined : summary,
      compact,
      copy(locale, [
        `${compact}阅读器按原稿页码编排，可翻阅前后章节，或用页码索引跳转到已收录的页面。`,
        `${compact} ${missing ? 'Browse the full page index.' : 'Use the index to jump to any original page number.'}`,
        `${compact}ページ一覧から原稿の番号を選び、収録済みのページへ移動できます。`,
      ]),
    );
  }

  const amount =
    total === undefined || (serial && !total)
      ? ''
      : counted(locale, total, serial ? ['页', 'page', 'pages', 'ページ'] : ['件作品', 'work', 'works', '件の作品']);
  const heading = copy(locale, [
    `《${title}》${by ? `由${by}创作` : serial ? '连载漫画' : '专题'}${amount ? `，${guide ? '关联' : '共'} ${amount}` : ''}。`,
    `${title}${by ? ` by ${by}` : ''}${amount ? ` (${amount})` : ''}${!name ? (serial ? ' serial archive' : ' collection') : ''}.`,
    `${by ? `${by}の` : ''}『${title}』${amount ? `（全${amount}）` : ''}。`,
  ]);
  const compact = serial
    ? copy(locale, [
        `在${site}按原稿页码在线阅读，查看封面、原图、出处和作者署名。`,
        `Read on ${site} with original pages, sources and credits.`,
        `${site}で原稿のページ順に読めます。表紙、原画、出典、作者名を確認できます。`,
      ])
    : copy(locale, [
        `在${site}浏览${guide ? '推荐作品' : '主题合集'}，查看高清原图、出处、署名与使用许可${zip ? '，也可下载 ZIP' : ''}。`,
        `Explore on ${site}. ${zip ? 'Download the ZIP and check each image’s source and license.' : 'Find originals, sources and licenses.'}`,
        `${site}で特集を閲覧し、原画、出典、利用許諾を確認できます。${zip ? 'ZIPでまとめて保存できます。' : ''}`,
      ]);
  return describe(
    locale,
    heading,
    normalize(summary) === normalize(name) ? undefined : summary,
    compact,
    copy(locale, [
      `${compact}${serial ? '可从封面进入阅读器，也可通过页码索引跳到指定的原稿页面。' : '可逐件打开作品详情，了解作者标注的来源信息和转载时需要遵守的条件。'}`,
      `${compact} ${serial ? 'Jump to any original page number from the cover or the page index.' : zip ? 'See each work for attribution.' : 'Open individual works to check creator credits and download images.'}`,
      `${compact}${serial ? '表紙から読み始めたり、ページ一覧で原稿の番号を選んで移動したりできます。' : '特集の掲載順に作品をめぐり、各作品の詳細で作者名も確認できます。'}`,
    ]),
  );
}

type EventView = 'all' | 'current' | 'archive';

export function eventsSeoDescription(locale: Locale, view: EventView, total?: number) {
  const site = tr(locale, 'site');
  if (view === 'current')
    return copy(locale, [
      `在${site}查看 AI 娘社区正在进行的共创活动。开放征集时可了解活动主题、参与方式与截稿日期，并从活动详情找到投稿入口。等待新活动期间也可回看往期作品。`,
      `Check ${site} for open AI-girl community events, including themes, deadlines and entry details. Browse past collaborations while waiting for the next event.`,
      `${site}で開催中のAI娘コミュニティの共同制作イベントを確認できます。募集があるときはテーマ、応募方法、締切を確認できます。次の募集を待つ間は過去のイベントも振り返れます。`,
    ]);
  if (view === 'archive') {
    const count = counted(locale, total, [
      '场往期共创活动',
      'past community event',
      'past community events',
      '件の過去の共同制作イベント',
    ]);
    return copy(locale, [
      `${site}归档了${total === undefined ? '社区的' : ' '}${count}，包括 AI 娘二创网站的设计征集。可查看活动主题、征集时间与回顾文章，并沿着展览与项目仓库链接浏览投稿作品。`,
      `Revisit ${count} on ${site}. See what AI-girl fans made, read the event recaps, and follow links to exhibitions and project repositories.`,
      `${site}で${count}を振り返れます。AI娘の二次創作サイトのデザイン募集など、各回のテーマと開催記録を読み、展示ページやリポジトリから応募作品を閲覧できます。`,
    ]);
  }
  return copy(locale, [
    `${site}的活动中心汇集 AI 娘社区的共创征集与往期回顾。查看当前活动的主题、参与方式和截稿日期，也能从历史活动的记录找到投稿作品、展览与相关项目仓库。`,
    `Find current AI-girl community events and past collaborations on ${site}. Check entry details and deadlines, or explore recaps and submitted creations.`,
    `${site}のイベントページでAI娘コミュニティの共同制作の募集と開催記録を確認できます。開催中の企画の応募方法や締切を調べ、過去の展示や応募作品も閲覧できます。`,
  ]);
}

export function eventSeoDescription(
  locale: Locale,
  title: string,
  summary: string,
  archived: boolean,
  exhibition: boolean,
) {
  const site = tr(locale, 'site');
  const name = excerpt(locale, normalize(title), 50) || tr(locale, 'events');
  const heading = copy(locale, [
    `${site}的「${name}」${archived ? '活动回顾' : '活动详情'}。`,
    `${archived ? 'Revisit' : 'Explore'} ${name} on ${site}.`,
    `${site}の「${name}」${archived ? 'の開催記録です' : 'の詳細です'}。`,
  ]);
  const compact = archived
    ? copy(locale, [
        `回看社区共创的主题和征集信息${exhibition ? '，并从活动展览浏览投稿作品' : ''}。`,
        `Review the collaboration theme and submission details${exhibition ? ', and browse the exhibition' : ''}.`,
        `共同制作のテーマや募集の内容を振り返れます${exhibition ? '。展示ページで応募作品も見られます' : ''}。`,
      ])
    : copy(locale, [
        '了解活动主题、参与方式和征集时间，查看本次社区共创的详细说明。',
        'Check the theme, schedule and participation details for this community collaboration.',
        '共同制作のテーマ、募集の日程と参加方法を確認し、企画の詳細をご覧ください。',
      ]);
  return describe(
    locale,
    heading,
    normalize(summary) === normalize(title) ? undefined : summary,
    compact,
    copy(locale, [
      `${compact}想了解社区还做过哪些企划，可从活动目录查看 AI 娘社区的其他征集与历次共创回顾。`,
      `${compact} The event hub also lists other collaborations.`,
      `${compact}イベント一覧から、AI娘コミュニティのほかの企画や開催記録も確認できます。`,
    ]),
  );
}

export function linksSeoDescription(locale: Locale, projects: boolean, total?: number) {
  const site = tr(locale, 'site');
  if (projects) {
    const count = counted(locale, total, [
      '个社区项目',
      'community project',
      'community projects',
      '件のコミュニティプロジェクト',
    ]);
    return copy(locale, [
      `在${site}浏览${total === undefined ? '' : ' '}${count}，查找 AI 娘图片档案、表情包素材库、角色设定图与开源工具。可以按项目类型筛选，查看项目简介，再前往原站或仓库了解使用方式。`,
      `Explore ${count} on ${site}, from AI-girl art archives and character references to open-source tools. Open the original sites and repositories.`,
      `${site}に掲載された${count}から、AI娘の画像アーカイブ、スタンプ素材、キャラクター設定、オープンソースのツールを探せます。各サイトやリポジトリへのリンクもあります。`,
    ]);
  }
  const count = counted(locale, total, ['条友情链接', 'friend link', 'friend links', '件のリンク']);
  return copy(locale, [
    `${site}的友链墙收录了${total === undefined ? '社区' : ' '}${count}。从站点简介找到 AI 娘社区朋友经营的网站与创作项目，打开链接浏览原站，也可从友链墙提交你想推荐的网站。`,
    `Browse ${count} on ${site} to discover websites and projects from the AI-girl community. Open the original sites or suggest a link for the directory.`,
    `${site}のリンク集で${count}を閲覧できます。AI娘コミュニティの仲間が運営するサイトや制作プロジェクトを紹介しています。元のサイトを訪れたり、新しいリンクを提案したりできます。`,
  ]);
}

export function changelogSeoDescription(locale: Locale) {
  const site = tr(locale, 'site');
  return copy(locale, [
    `查阅${site}按日期记录的更新日志，了解站点架构重构、看图台与连载阅读器等功能上线的时间。日志也记录图库归档、投稿流程及开放数据接口的变更，方便回查各版本的调整。`,
    `Read the ${site} changelog for dated updates to the site architecture, gallery archive, image viewer, serial reader and public data API.`,
    `${site}の更新履歴で、サイト構成の変更や画像ビューアー、連載リーダーなどの公開時期を確認できます。画像のアーカイブ、投稿手順、公開データAPIの変更も日付順に掲載しています。`,
  ]);
}

export function communitySeoDescription(locale: Locale) {
  const site = tr(locale, 'site');
  return copy(locale, [
    `加入${site}的 Discord、QQ 群或关注微信公众号，和社区交流 AI 娘二创。这里可以提交图片或 ZIP 合集，登记视频作者、参与社区共创活动，也能为图库补充作品出处或更正信息。`,
    `Join ${site} on Discord, QQ or WeChat. Share AI-girl fan art, submit images or ZIP archives, register as a video creator, and join community events.`,
    `${site}のDiscord、QQグループ、WeChat公式アカウントはこちら。AI娘の二次創作を共有し、画像やZIPの投稿、動画作者の登録、コミュニティの共同制作イベントへの参加ができます。`,
  ]);
}
