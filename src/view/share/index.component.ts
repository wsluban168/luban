// 开源项目，未经作者同意，不得以抄袭/复制代码/修改源代码版权信息。
// Copyright @ 2018-present xiejiahe. All rights reserved.
// See https://github.com/xjh22222228/nav
// 分享收录页：Web Share Target (GET) -> /share?title=&text=&url=

import { Component, ElementRef, ViewChild } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import { NzMessageService } from 'ng-zorro-antd/message'
import { NzInputModule } from 'ng-zorro-antd/input'
import { NzButtonModule } from 'ng-zorro-antd/button'
import { NzSelectModule } from 'ng-zorro-antd/select'
import { NzAlertModule } from 'ng-zorro-antd/alert'
import { LogoComponent } from 'src/components/logo/logo.component'
import { LoginComponent } from 'src/components/login/login.component'
import { $t } from 'src/locale'
import { navs, settings } from 'src/store'
import { isLogin } from 'src/utils/user'
import { isSelfDevelop, getTempId } from 'src/utils/utils'
import { getTextContent, queryString } from 'src/utils'
import { pushDataByAny, setNavs } from 'src/utils/web'
import {
  dfsNavs,
  cleanWebAttrs,
  removeTrailingSlashes,
  transformSafeHTML,
} from 'src/utils/pureUtils'
import { getWebInfo, updateFileContent } from 'src/api'
import { DB_PATH } from 'src/constants'
import type { IWebProps, INavProps } from 'src/types'

const LAST_CLASS_KEY = 'SHARE_LAST_CLASS'
const LAST_PATH_KEY = 'SHARE_LAST_PATH'
// 下拉中「+ 新建分类」的占位值
const NEW_CLASS = '__new_class__'
const URL_RE = /https?:\/\/[^\s"'<>，。]+/i
// 没写 http(s):// 的网址，如 example.com/path
const BARE_URL_RE =
  /(?:^|[\s(（"'])((?:www\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[\/?#][^\s"'<>，。]*)?)/i

function findUrl(s: string): { raw: string; url: string } | null {
  const full = s.match(URL_RE)?.[0]
  if (full) return { raw: full, url: full }
  const bare = s.match(BARE_URL_RE)?.[1]
  if (bare) return { raw: bare, url: `https://${bare}` }
  return null
}

function withScheme(url: string): string {
  const v = String(url || '').trim()
  if (!v || /^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return v
  return BARE_URL_RE.test(v) ? `https://${v}` : v
}

// 网站只能放在三级分类下（INavThreeProp.nav: IWebProps[]），所以选到第三级
type Level = 0 | 1 | 2

interface ClassOption {
  id: number
  label: string
  isNew: boolean
}

// 还未保存的新建分类，保存时与网站一起写入（与后台「新增分类」同结构）
interface DraftClass {
  id: number
  title: string
  level: Level
  parentId: number | null
}

function normalizeUrl(url: string): string {
  return removeTrailingSlashes(String(url || '').trim())
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .toLowerCase()
}

@Component({
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    NzInputModule,
    NzButtonModule,
    NzSelectModule,
    NzAlertModule,
    LogoComponent,
    LoginComponent,
  ],
  selector: 'app-share',
  templateUrl: './index.component.html',
  styleUrls: ['./index.component.scss'],
})
export default class ShareComponent {
  readonly $t = $t
  readonly isLogin = isLogin
  showLogin = false
  title = ''
  url = ''
  desc = ''
  icon = ''
  readonly NEW_CLASS = NEW_CLASS
  readonly levels: Level[] = [0, 1, 2]
  readonly levelLabels = ['_shareLevel1', '_shareLevel2', '_shareLevel3']
  // 当前选中的 一级/二级/三级 分类 id
  path: Array<number | null> = [null, null, null]
  options: ClassOption[][] = [[], [], []]
  drafts: DraftClass[] = []
  creating: Level | null = null
  newName = ''
  private searchText: string[] = ['', '', '']
  private lastIds: number[] = []
  private tempSeq = 0
  @ViewChild('newInput') newInput?: ElementRef<HTMLInputElement>
  repeat: { breadcrumb: string; name: string } | null = null
  getting = false
  submitting = false

  constructor(
    private router: Router,
    private message: NzMessageService,
  ) {
    this.parseShare()
    this.initPath()
    if (this.url) {
      this.onUrlBlur()
    }
  }

  // 从 url / text / title 中提取网址，剩余文字作为标题或描述
  private parseShare() {
    const q = queryString(false) as Record<string, any>
    const pick = (v: unknown) => (Array.isArray(v) ? v[0] : v || '') as string
    const sTitle = pick(q['title']).trim()
    const sText = pick(q['text']).trim()
    const sUrl = pick(q['url']).trim()
    const hit = [sUrl, sText, sTitle].map(findUrl).find(Boolean) || null
    const strip = (s: string) => (hit ? s.replace(hit.raw, '').trim() : s)
    const rest = strip(sText)
    this.url = hit?.url || ''
    this.title = strip(sTitle) || rest
    this.desc = rest && rest !== this.title ? rest : ''
  }

  // ---------- 分类级联选择 ----------

  // 某一级下的子分类（真实 + 未保存的新建）
  private children(level: Level, parentId: number | null): ClassOption[] {
    let real: any[] = []
    if (level === 0) {
      real = navs()
    } else if (parentId != null) {
      const parent = this.findReal(level - 1, parentId)
      real = parent?.nav || []
    }
    const list: ClassOption[] = real.map((item) => ({
      id: item.id,
      label: getTextContent(item.title),
      isNew: false,
    }))
    this.drafts
      .filter((d) => d.level === level && d.parentId === parentId)
      .forEach((d) => list.unshift({ id: d.id, label: d.title, isNew: true }))
    return list
  }

  // 在真实数据中按层级查找分类
  private findReal(level: number, id: number): any {
    let list: any[] = navs()
    for (let l = 0; l <= level; l++) {
      if (l === level) return list.find((item) => item.id === id) || null
      const pid = this.path[l]
      const parent = list.find((item) => item.id === pid)
      if (!parent) return null
      list = parent.nav || []
    }
    return null
  }

  private refreshOptions() {
    this.levels.forEach((level) => {
      this.options[level] = this.children(
        level,
        level === 0 ? null : this.path[level - 1],
      )
    })
  }

  // 选中某一级后，自动补全下级：优先上次用过的，其次第一个
  private fillBelow(level: Level) {
    for (let l = level + 1; l <= 2; l++) {
      const opts = this.children(l as Level, this.path[l - 1])
      const last = this.lastIds[l]
      const hit = opts.find((o) => o.id === last) || opts[0]
      this.path[l] = this.path[l - 1] == null ? null : (hit?.id ?? null)
    }
    this.refreshOptions()
  }

  private initPath() {
    try {
      const saved = JSON.parse(localStorage.getItem(LAST_PATH_KEY) || 'null')
      if (Array.isArray(saved?.ids)) this.lastIds = saved.ids.map(Number)
      // 兼容旧版本只存了三级 id；或 id 变了时按名称找回
      const titles: string[] = Array.isArray(saved?.titles) ? saved.titles : []
      if (!this.lastIds.length) {
        const old = Number(localStorage.getItem(LAST_CLASS_KEY))
        navs().forEach((one) =>
          one.nav?.forEach((two) =>
            two.nav?.forEach((three) => {
              if (three.id === old) this.lastIds = [one.id, two.id, three.id]
            }),
          ),
        )
      }
      let list: any[] = navs()
      this.levels.forEach((l) => {
        const item =
          list.find((x) => x.id === this.lastIds[l]) ||
          list.find((x) => titles[l] && getTextContent(x.title) === titles[l])
        if (item) this.lastIds[l] = item.id
        list = item?.nav || []
      })
    } catch {
      this.lastIds = []
    }
    const one = this.children(0, null)
    this.path[0] =
      (one.find((o) => o.id === this.lastIds[0]) || one[0])?.id ?? null
    this.fillBelow(0)
  }

  onPick(level: Level, value: number | string) {
    if (value === NEW_CLASS) {
      this.startCreate(level)
      return
    }
    this.path[level] = value as number
    this.fillBelow(level)
  }

  onSearch(level: Level, text: string) {
    this.searchText[level] = text || ''
  }

  // 搜索时「+ 新建分类」一直保留
  filterOption = (input: string, option: any): boolean => {
    if (option?.nzValue === NEW_CLASS) return true
    const label = String(option?.nzLabel ?? '').toLowerCase()
    return label.includes(String(input || '').toLowerCase())
  }

  startCreate(level: Level) {
    this.creating = level
    this.newName = this.searchText[level].trim()
    this.searchText[level] = ''
    setTimeout(() => this.newInput?.nativeElement.focus(), 50)
  }

  cancelCreate() {
    this.creating = null
    this.newName = ''
  }

  confirmCreate() {
    const level = this.creating
    const title = this.newName.trim()
    if (level == null) return
    if (!title) {
      this.message.error($t('_shareNewClassPh'))
      return
    }
    const parentId = level === 0 ? null : this.path[level - 1]
    const same = this.children(level, parentId).find(
      (o) => o.label.trim() === title,
    )
    this.creating = null
    this.newName = ''
    if (same) {
      this.message.info($t('_shareClassExists'))
      this.onPick(level, same.id)
      return
    }
    // 与后台 edit-class 新增分类相同的 id 生成方式
    const id = getTempId() - this.tempSeq++
    this.drafts.push({ id, title, level, parentId })
    this.path[level] = id
    this.fillBelow(level)
    // 新建的分类下面还是空的，直接进入下一级新建
    if (level < 2) {
      this.startCreate((level + 1) as Level)
    }
  }

  trackById = (_: number, o: ClassOption) => o.id

  get pathLabels(): string[] {
    return this.levels
      .map((l) => this.options[l].find((o) => o.id === this.path[l])?.label)
      .filter(Boolean) as string[]
  }

  get hasNewInPath(): boolean {
    return this.path.some((id) => this.drafts.some((d) => d.id === id))
  }

  // 把路径上的新建分类写入 navs，结构与后台「新增分类」一致：
  // { id, title, icon, ownVisible, nav: [] }，一级 unshift 到 navs，其他用 pushDataByAny
  private applyDrafts(): boolean {
    for (const level of this.levels) {
      const id = this.path[level]
      const draft = this.drafts.find((d) => d.id === id)
      if (!draft) continue
      const params: Record<string, any> = {
        id: draft.id,
        title: draft.title,
        icon: '',
        ownVisible: false,
        nav: [],
      }
      if (level === 0) {
        const next = [params as INavProps, ...navs()]
        navs.set(next)
        setNavs(next)
      } else if (!pushDataByAny(this.path[level - 1] as number, params)) {
        return false
      }
      this.drafts = this.drafts.filter((d) => d.id !== draft.id)
    }
    return true
  }

  get validUrl(): boolean {
    try {
      const { protocol } = new URL(this.url.trim())
      return protocol === 'http:' || protocol === 'https:'
    } catch {
      return false
    }
  }

  checkRepeat() {
    this.repeat = null
    const target = normalizeUrl(this.url)
    if (!target) return
    dfsNavs({
      navs: navs(),
      breadcrumb: true,
      webCallback: (web, extra) => {
        if (normalizeUrl(web.url) === target) {
          this.repeat = {
            breadcrumb: (extra?.breadcrumb || []).join(' / '),
            name: getTextContent(web.name),
          }
          return true
        }
        return false
      },
    })
  }

  async onUrlBlur() {
    this.url = withScheme(this.url)
    this.checkRepeat()
    if (!this.validUrl || !settings().openSearch) return
    if (this.icon && this.title && this.desc) return
    this.getting = true
    try {
      const res = await getWebInfo(this.url)
      if (res['url'] && !this.icon) this.icon = res['url']
      if (res['title'] && !this.title) this.title = res['title']
      if (res['description'] && !this.desc) this.desc = res['description']
    } finally {
      this.getting = false
    }
  }

  goHome() {
    this.router.navigate(['/'])
  }

  // 保存：与站内「新增网站」+「同步」同一路径（pushDataByAny -> updateFileContent(DB_PATH)）
  async handleSave() {
    if (!this.isLogin) {
      this.showLogin = true
      return
    }
    const title = this.title.trim()
    if (!this.validUrl) {
      this.message.error($t('_shareInvalidUrl'))
      return
    }
    const parentId = this.path[2]
    if (!title || parentId == null) {
      this.message.error(!title ? $t('_title') : $t('_shareSelectCategory'))
      return
    }
    const breadcrumb = this.pathLabels
    const payload: IWebProps = {
      id: getTempId(),
      name: transformSafeHTML(title),
      desc: transformSafeHTML(this.desc.trim()),
      breadcrumb,
      rate: 5,
      top: false,
      index: '',
      ownVisible: false,
      icon: this.icon.trim(),
      url: this.url.trim(),
      tags: [],
      topTypes: [],
    }
    const snapshot = navs()
    const draftsSnapshot = [...this.drafts]
    this.submitting = true
    try {
      // 新建分类 + 网站先写入本地，再一次性提交（一次 commit）
      const ok = this.applyDrafts() && pushDataByAny(parentId, payload)
      if (!ok) {
        navs.set(snapshot)
        setNavs(snapshot)
        this.drafts = draftsSnapshot
        throw new Error('category not found')
      }
      localStorage.setItem(LAST_CLASS_KEY, String(parentId))
      localStorage.setItem(
        LAST_PATH_KEY,
        JSON.stringify({ ids: this.path, titles: breadcrumb }),
      )
      if (!isSelfDevelop) {
        await updateFileContent({
          message: 'update db',
          content: JSON.stringify(cleanWebAttrs(navs())),
          path: DB_PATH,
        })
      }
      this.message.success($t('_shareSaved'))
      setTimeout(() => this.goHome(), 800)
    } catch {
      this.message.error($t('_shareSaveFail'))
      this.refreshOptions()
      this.checkRepeat()
    } finally {
      this.submitting = false
    }
  }
}
