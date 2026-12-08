// 开源项目，未经作者同意，不得以抄袭/复制代码/修改源代码版权信息。
// Copyright @ 2018-present xiejiahe. All rights reserved.
// See https://github.com/xjh22222228/nav
// 分享收录页：Web Share Target (GET) -> /share?title=&text=&url=

import { Component } from '@angular/core'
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
import { pushDataByAny } from 'src/utils/web'
import {
  dfsNavs,
  cleanWebAttrs,
  removeTrailingSlashes,
  transformSafeHTML,
} from 'src/utils/pureUtils'
import { getWebInfo, updateFileContent } from 'src/api'
import { DB_PATH } from 'src/constants'
import type { IWebProps } from 'src/types'

const LAST_CLASS_KEY = 'SHARE_LAST_CLASS'
const URL_RE = /https?:\/\/[^\s"'<>，。]+/i

interface ClassOption {
  id: number
  label: string
  breadcrumb: string[]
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
  parentId: number | null = null
  classOptions: ClassOption[] = []
  repeat: { breadcrumb: string; name: string } | null = null
  getting = false
  submitting = false

  constructor(
    private router: Router,
    private message: NzMessageService,
  ) {
    this.parseShare()
    this.classOptions = this.getClassOptions()
    const last = Number(localStorage.getItem(LAST_CLASS_KEY))
    const hasLast = this.classOptions.some((item) => item.id === last)
    this.parentId = hasLast ? last : (this.classOptions[0]?.id ?? null)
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
    const found = [sUrl, sText, sTitle].map((s) => s.match(URL_RE)?.[0])
    const url = found.find(Boolean) || ''
    const rest = sText.replace(url, '').trim()
    this.url = url
    this.title = sTitle.replace(url, '').trim() || rest
    this.desc = rest && rest !== this.title ? rest : ''
  }

  private getClassOptions(): ClassOption[] {
    const list: ClassOption[] = []
    navs().forEach((one) => {
      one.nav?.forEach((two) => {
        two.nav?.forEach((three) => {
          const breadcrumb = [one.title, two.title, three.title].map((t) =>
            getTextContent(t),
          )
          list.push({ id: three.id, label: breadcrumb.join(' / '), breadcrumb })
        })
      })
    })
    return list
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
    this.url = this.url.trim()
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
    if (!title || this.parentId == null) {
      this.message.error(!title ? $t('_title') : $t('_shareSelectCategory'))
      return
    }
    const cls = this.classOptions.find((item) => item.id === this.parentId)
    const payload: IWebProps = {
      id: getTempId(),
      name: transformSafeHTML(title),
      desc: transformSafeHTML(this.desc.trim()),
      breadcrumb: cls?.breadcrumb ?? [],
      rate: 5,
      top: false,
      index: '',
      ownVisible: false,
      icon: this.icon.trim(),
      url: this.url.trim(),
      tags: [],
      topTypes: [],
    }
    this.submitting = true
    try {
      const ok = pushDataByAny(this.parentId, payload)
      if (!ok) throw new Error('category not found')
      localStorage.setItem(LAST_CLASS_KEY, String(this.parentId))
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
    } finally {
      this.submitting = false
    }
  }
}
