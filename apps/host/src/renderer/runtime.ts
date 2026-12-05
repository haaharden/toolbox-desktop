import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactDOMClient from 'react-dom/client'
import * as JSX from 'react/jsx-runtime'
import { HOST_API_LEVEL } from '@toolbox/sdk'
import * as ui from '@toolbox/ui'
import css from './styles.css?inline'

Object.defineProperty(globalThis, Symbol.for('toolbox.runtime.v1'), {
  value: Object.freeze({
    react: React, 'react-dom': ReactDOM, 'react-dom/client': ReactDOMClient,
    'react/jsx-runtime': JSX, '@toolbox/sdk': Object.freeze({ HOST_API_LEVEL }), '@toolbox/ui': ui,
  }),
})

export const sharedStyles = new CSSStyleSheet()
sharedStyles.replaceSync(css)
const tailwindProperties = new CSSStyleSheet()
const registeredProperties = new Set([...sharedStyles.cssRules].flatMap(rule => rule instanceof CSSPropertyRule ? [rule.name] : []))
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sharedStyles, tailwindProperties]

export function registerTailwindProperties(sheet: CSSStyleSheet) {
  // Chromium only applies @property registrations in document stylesheets.
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSPropertyRule) || !rule.name.startsWith('--tw-') || registeredProperties.has(rule.name)) continue
    tailwindProperties.insertRule(rule.cssText, tailwindProperties.cssRules.length)
    registeredProperties.add(rule.name)
  }
}
