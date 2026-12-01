import { tr, type Locale } from '../lib/i18n';
import characterProfiles from '../../../../scripts/character-profiles.json';

// The public archive count includes serial pages as well as gallery works.
export function homeMeta(count: number, locale: Locale = 'zh') {
  const siteName = tr(locale, 'site');
  const copy = {
    zh: ['蓝色大肥鱼（大肥鱼）— DeepSeek娘表情包与 AI 娘二创图库', `蓝色大肥鱼（大肥鱼、鲸鱼娘）是 DeepSeek娘的社区昵称。本站是非官方同人档案，收录 ${count} 件 AI 娘表情包、梗图、插画与漫画，可按角色找图、下载原图并查看来源与授权。`],
    'zh-hant': ['藍色大肥魚（大肥魚）— DeepSeek娘表情包與 AI 娘二創圖庫', `藍色大肥魚（大肥魚、鯨魚娘）是 DeepSeek娘的社群暱稱。本站是非官方同人檔案，收錄 ${count} 件 AI 娘表情包、梗圖、插畫與漫畫，可依角色找圖、下載原圖並查看來源與授權。`],
    en: [`${siteName} — Memes & AI Girl Fan Art Archive`, `Browse ${count} AI girl memes, stickers, illustrations and comics in the unofficial ${siteName} archive, with original downloads, sources and license information.`],
    ja: [`${siteName} — スタンプ・AI娘ファンアート集`, `${siteName}は、AIキャラクターのスタンプ、ミーム、イラスト、漫画を${count}件収録する非公式アーカイブです。元画像、出典、利用許諾を確認できます。`],
  };
  const [title, description] = copy[locale];
  return { title, description };
}

export const characterSearchAliases: Partial<Record<string, readonly [string, string, string]>> = {
  deepseek: ['蓝色大肥鱼 / 鲸鱼娘', 'Whale Girl', 'クジラの少女'],
  qwen: ['千问娘 / 千问大小姐', 'Qwen / Qianwen', 'Qwen・千問'],
  gpt: ['ChatGPT娘 / GPT龙娘', 'ChatGPT / GPT Dragon Girl', 'ChatGPT・GPTドラゴン娘'],
  claude: ['克劳德娘 / Claude娘化', 'Claude personification', 'Claudeの擬人化'],
  gemini: ['双子星娘', 'Google Gemini', 'Google Gemini'],
  doubao: ['豆大妈 / Seed娘', 'Doubao / Seed', 'Doubao・Seed'],
  kimi: ['月之暗面娘', 'Moonshot Kimi', 'Moonshot Kimi'],
  grok: ['xAI娘 / 小G娘', 'xAI Grok', 'xAI Grok'],
  glm: ['智谱娘 / 智谱清言娘', 'Zhipu GLM', 'Zhipu GLM'],
  minimax: ['海螺AI / 星野', 'Hailuo AI', 'Hailuo AI'],
  hunyuan: ['腾讯混元 / HY娘', 'Tencent Hunyuan', 'Tencent Hunyuan'],
  mimo: ['小米MiMo / 米莫', 'Xiaomi MiMo', 'Xiaomi MiMo'],
  stepfun: ['阶跃星辰 / Step酱', 'StepFun', 'StepFun'],
  codex: ['OpenAI Codex / 法典魔导师', 'OpenAI Codex', 'OpenAI Codex'],
  gemma: ['Google Gemma / 红宝石猫娘', 'Google Gemma', 'Google Gemma'],
};

const fallbackCharacterIds = new Set(['deepseek', 'gpt', 'claude', 'glm', 'gemini', 'kimi', 'qwen', 'doubao', 'grok']);
export const characterIntros = new Map(characterProfiles.filter(({ id }) => fallbackCharacterIds.has(id))
  .map(({ id, description, i18n }) => [id, [description, i18n.en.description, i18n.ja.description]] as const));

export const guides = [
  { id: 'gemini-memes', character: 'gemini', type: 'meme',
    name: ['Gemini 梗图与表情包', 'Gemini Chan Memes & Reaction Images', 'Gemini Chanのミーム・スタンプ'],
    summary: ['从 Gemini娘的聊天反应、台词和情绪标签找梗图。打开作品详情查看完整图片、原始来源和授权，再挑选适合当前对话的表情。', 'Find Gemini Chan memes through chat reactions, dialogue and mood tags. Open a work for its full image, original source and license information before choosing a reaction for your conversation.', 'Gemini Chanの会話のリアクション、セリフ、気分のタグからネタ画像を探せます。作品の詳細で全体の画像、出典、利用許諾を確認してからお選びください。'] },
  { id: 'deepseek-whale', character: 'deepseek',
    name: ['DeepSeek 鲸鱼娘·哦鲸鲸', 'DeepSeek Chan: The Whale Girl', 'DeepSeek Chan・クジラの少女'],
    summary: ['鲸鱼娘、蓝色大肥鱼、大肥鱼和哦鲸鲸，都是查找 DeepSeek娘二创的线索。这些称呼不代表唯一设定；从角色档案与作品来源了解不同创作者的鲸鱼娘形象。', 'Fans also call DeepSeek Chan the whale girl. Explore the character archive and original sources to see how different creators depict her.', 'DeepSeek Chanはクジラの少女とも呼ばれます。キャラクターのアーカイブと出典から、作者ごとの解釈を探せます。'] },
  { id: 'deepseek-girl', character: 'deepseek',
    name: ['DeepSeek girl：AI 娘同人图导览', 'DeepSeek Girl Fan Art', 'DeepSeek girl・ファンアートガイド'],
    summary: ['搜索 DeepSeek girl 时，可以从这里进入 DeepSeek娘的表情包、插画、设定图与漫画。本站提供英文作品说明、来源和授权信息；每个角色形象都是社区二创，请以原作品为准。', 'Looking for DeepSeek girl fan art? Explore DeepSeek Chan memes, illustrations, character designs and comics with English descriptions, artist credits and source links. This is an unofficial community archive; check each work for its design and usage permissions.', 'DeepSeek girlのファンアートを探す方へ。DeepSeek Chanのミーム、イラスト、設定画、漫画を、作品説明、クレジット、出典とともにご覧いただけます。非公式の二次創作アーカイブです。'] },
];
export const guidePath = (guide: { id: string }) => '/topics/' + guide.id;
