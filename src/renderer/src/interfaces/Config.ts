export interface Config {
  colors: {
    primaryBackground: string
    primaryText: string
    secondaryBackground: string
    secondaryText: string
  }
  assets: {
    background: string
    backgroundNames: string
    logo: string
    logoInverted: string
    useDefaultAssets: boolean
    maxLogoSize: number
    logoVerticalPosition: number
  }
  fonts: {
    slidesFont: string
    useBoldTitles: boolean
  }
  audibleNames: {
    enabled: boolean
    delayBeforePlayback: number
    gapBetweenNames: number
    autoPlayback: boolean
    continuousPlayback: boolean
    showNamesOnSideOnly: boolean
    sideOnlyNameFontSize?: number
    overlayControls?: boolean
    playOnly?: boolean
  }
  namesPrecedence: number
  distributeNames?: boolean
  balanceNamesPages?: boolean
  slideTransitions: boolean
  transitionDuration: number
  ndiOutput?: boolean
  ndiFrameRate?: number
}
