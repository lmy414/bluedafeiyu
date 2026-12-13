// This entry is available from Vite dev only. It is not imported by the admin application.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, AlertDescription, AlertTitle } from '@dafeiyu/ui/coss/alert';
import { Badge } from '@dafeiyu/ui/coss/badge';
import { Button } from '@dafeiyu/ui/coss/button';
import { Card, CardHeader, CardTitle, CardDescription, CardPanel } from '@dafeiyu/ui/coss/card';
import { Checkbox } from '@dafeiyu/ui/coss/checkbox';
import { SegmentedControl, SegmentedControlItem } from '@dafeiyu/ui/coss/segmented-control';
import { GalleryFilters } from '@dafeiyu/ui/GalleryFilters';
import { SearchBar, Sections, Trail, MorePages } from '@dafeiyu/ui/Navigation';
import { ConfirmDialog, Field, Status, Table, ToastProvider, useToast } from './components/ui';
import './ui-review.css';

const site = 'http://127.0.0.1:4330';
const roles = ['DeepSeek', 'Claude', 'Gemini', 'Grok'].map(role => ({ label: role + '娘', value: role.toLowerCase() }));
const sorts = [{ value: 'newest', label: '最新发布' }, { value: 'downloads', label: '下载量' }, { value: 'popular', label: '浏览量' }];
const labels = { characters: '角色', sort: '排序', hint: '同时包含所选角色', clear: '清空', apply: '应用筛选', empty: '没有匹配项', limit: '最多可选 12 个角色。' };
const samples = [
  { label: '图库', href: site + '/' },
  { label: '角色档案', href: site + '/characters/deepseek' },
  { label: '专题', href: site + '/topics' },
  { label: '投稿', href: site + '/submit' },
];
const colors = [
  ['正文', 'foreground'], ['次要文字', 'muted-foreground'], ['主操作', 'primary'], ['选中', 'accent'],
  ['控件轮廓', 'field-border'], ['成功', 'success'], ['警告', 'warning'], ['危险操作', 'destructive'],
];

function Review() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'light');
  const [dialog, setDialog] = useState(false);
  const notify = useToast();
  const query = new URLSearchParams(location.search);
  const order = (query.get('character') || '').split(',').filter(id => roles.some(role => role.value === id));
  const sort = sorts.find(s => s.value === query.get('sort'))?.value ?? 'newest';
  return <main>
    <header className="review-row">
      <div><p>蓝色大肥鱼 · coss ui</p><h1>组件对照</h1></div>
      <SegmentedControl aria-label="主题" role="group">
        {(['light', 'dark'] as const).map(mode => <SegmentedControlItem key={mode} aria-pressed={mode === theme}
          onClick={() => { document.documentElement.dataset.theme = mode; setTheme(mode); }}>
          {mode === 'light' ? '明色' : '暗色'}
        </SegmentedControlItem>)}
      </SegmentedControl>
    </header>
    <Card>
      <CardHeader><CardTitle>主题与状态</CardTitle><CardDescription>切换主题可检查前后台共用的颜色。下方控件均可试用。</CardDescription></CardHeader>
      <CardPanel>
        <ul className="palette">{colors.map(([name, key]) => <li key={key}>
          <span style={{ backgroundColor: 'var(--' + key + ')' }} /><strong>{name}</strong><code>--{key}</code>
        </li>)}</ul>
      </CardPanel>
    </Card>
    <div className="review-grid">
      <Card>
        <CardHeader><CardTitle>导航与查找</CardTitle><CardDescription>导航、搜索和翻页会打开本地图库。筛选只更新当前页。</CardDescription></CardHeader>
        <CardPanel>
          <Trail label="面包屑" items={[samples[0]!, { label: '组件对照' }]} />
          <Sections label="页面入口" links={samples} current={-1} />
          <SearchBar action={site + '/search'} label="搜索角色、作品或标签" value="" submit="搜索" />
          <GalleryFilters roles={roles} sort={sort} sorts={sorts} limit={12} order={order} labels={labels} fields={[]} />
          <MorePages label="翻页" previous={{ href: site + '/', label: '首页' }} next={{ href: site + '/?page=2', label: '下一页' }} />
        </CardPanel>
      </Card>
      <Card>
        <CardHeader><CardTitle>编辑与确认</CardTitle><CardDescription>使用示例内容。保存和移除只展示操作反馈。</CardDescription></CardHeader>
        <CardPanel>
          <Field name="title" label="作品名称" value="鲸鱼娘的下午茶" />
          <label><Checkbox defaultChecked />显示作品署名</label>
          <div className="review-row">
            <Button onClick={() => notify('已预览保存反馈')}>保存</Button>
            <Button variant="destructive-outline" onClick={() => setDialog(true)}>移除</Button>
            <Button disabled variant="outline">未发布</Button>
            <Button loading>保存中</Button>
          </div>
          <Alert variant="info"><AlertTitle>投稿审核</AlertTitle><AlertDescription>确认图片来源和授权后再发布。</AlertDescription></Alert>
        </CardPanel>
      </Card>
    </div>
    <Card>
      <CardHeader><CardTitle>审核列表</CardTitle></CardHeader>
      <CardPanel>
        <Table label="示例作品" columns={['作品', '分类', '状态']}>
          <tr><th scope="row">鲸鱼娘的下午茶</th><td><Badge variant="secondary">插画</Badge></td><td><Status value="published" labels={{ published: '已发布' }} /></td></tr>
          <tr><th scope="row">打个招呼</th><td><Badge variant="secondary">梗图</Badge></td><td><Status value="hidden" labels={{ hidden: '已隐藏' }} /></td></tr>
        </Table>
      </CardPanel>
    </Card>
    {dialog && <ConfirmDialog title="移除示例作品？" description="这是本地组件演示，作品库中的记录不会改变。" label="确认移除"
      onCancel={() => setDialog(false)} onConfirm={() => notify('已预览移除反馈')} />}
  </main>;
}

createRoot(document.getElementById('root')!).render(<ToastProvider><Review /></ToastProvider>);
