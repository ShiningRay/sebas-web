// i18n 底座：中文原文直接作 key（keySeparator/nsSeparator 关闭，整句可作 key）。
// en 资源见 en.ts（译法对齐原型字典口径）；zh 只挂反译字典 status.ts（状态枚举/
// 表单标签/渠道名——源码标识是英文，中文模式靠它翻成中文，未登记的动态值原样返回英文）。
// 语言持久化在 localStorage（token 同级约定：非敏感偏好可进 localStorage）。

import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { en } from './en'
import { channelsZh, labelsZh, statusZh } from './status'

export type Locale = 'zh' | 'en'

const STORAGE_KEY = 'sebas.locale'

export function initialLocale(): Locale {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
}

void i18n.use(initReactI18next).init({
  lng: initialLocale(),
  fallbackLng: false,
  resources: { en: { translation: en }, zh: { translation: { ...statusZh, ...labelsZh, ...channelsZh } } },
  // React 渲染已转义，插值不必二次 escape；关闭分隔符让整句中文可作 key。
  interpolation: { escapeValue: false },
  keySeparator: false,
  nsSeparator: false,
  returnNull: false,
})

export function currentLocale(): Locale {
  return i18n.language === 'en' ? 'en' : 'zh'
}

export function setLocale(locale: Locale): void {
  void i18n.changeLanguage(locale)
  try {
    localStorage.setItem(STORAGE_KEY, locale)
  } catch {
    // 存储不可用时仅本会话生效
  }
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
}

document.documentElement.lang = currentLocale() === 'zh' ? 'zh-CN' : 'en'
