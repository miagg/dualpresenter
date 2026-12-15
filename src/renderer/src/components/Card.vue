<template>
  <div
    class="aspect-video overflow-hidden slides-content w-full h-full origin-top-left pointer-events-none relative"
    :class="{ 'slide-animated': animate, 'slide-entering': isEntering }"
    :style="{
      fontFamily: slideStyles.fontFamilyImportant,
      backgroundColor: backgroundColor,
      color: textColor,
      zoom: zoom,
      '--slide-transition-ms': `${transitionDuration}ms`,
      '--content-enter-ms': `${contentEnterDuration}ms`,
      '--content-enter-delay-ms': `${contentEnterDelay}ms`
    }"
    ref="cardElement"
  >
    <!-- Background and logo live outside the per-type blocks below, so moving to another
         slide swaps their src on the same <img> instead of destroying and re-creating it.
         A re-created <img> is decoded asynchronously, which makes the logo pop in a few
         frames late on the monitor outputs. -->
    <!-- z-0 isolates the background crossfade so it always stays beneath the slide content -->
    <div class="absolute inset-0 z-0">
      <Transition name="background-fade" :css="animate">
        <img
          v-if="cardBackgroundSrc"
          :key="animate ? cardBackgroundSrc : 'background'"
          :src="cardBackgroundSrc"
          alt="Background"
          decoding="sync"
          class="absolute inset-0 object-cover w-full h-full"
        />
      </Transition>
    </div>
    <img
      v-if="showCornerLogo && logoSrc"
      ref="cornerLogoElement"
      :src="logoSrc"
      alt="Logo"
      decoding="sync"
      class="absolute top-16 left-24 w-72 z-10"
    />

    <!-- Blank Card (kept mounted with v-show for the same reason) -->
    <div
      v-show="card.type === CardType.Blank"
      class="absolute inset-0 flex items-center justify-center z-10"
    >
      <div class="flex flex-col items-center justify-center relative w-full">
        <!-- Logo based on background -->
        <img
          v-if="logoSrc"
          ref="blankLogoElement"
          :src="logoSrc"
          alt="Logo"
          decoding="sync"
          :style="blankCardLogoStyles"
          class="transition-all duration-500 ease-in-out"
        />

        <!-- Name display area (only for "Side Only" Names cards when setting is enabled) -->
        <div
          v-if="props.config?.audibleNames?.showNamesOnSideOnly"
          class="name-stack absolute top-full mt-20 text-center transition-opacity duration-500 px-14"
        >
          <Transition name="name-dissolve" mode="out-in">
            <h2
              v-if="displayName"
              :key="displayName"
              class="font-bold text-white"
              :style="sideOnlyNameStyle"
            >
              {{ displayName }}
            </h2>
          </Transition>
        </div>
      </div>
    </div>

    <Transition name="content-fade" :css="animate">
      <!-- Title Card -->
      <div
        v-if="card.type === CardType.Title || card.type === CardType.Category"
        :key="contentKey"
        class="flex flex-col items-left justify-center h-full relative p-24"
        :style="{ color: textColor }"
      >
        <h1
          v-if="card.title"
          class="text-7xl z-10"
          :class="{ 'font-bold': props.config.fonts.useBoldTitles }"
          v-html="slideText(card.title)"
        />
        <h2
          v-if="card.subtitle"
          class="text-5xl mt-4 z-10 leading-tight"
          v-html="slideText(card.subtitle, countWords(card.title))"
        />
      </div>

      <!-- Names Card -->
      <div
        v-else-if="card.type === CardType.Names"
        :key="contentKey"
        class="flex flex-col h-full p-24 relative"
        :style="{ color: textColor }"
      >
        <h1
          v-if="namesHeading"
          class="text-5xl text-center z-10 -mt-6 px-96"
          v-html="slideText(namesHeading)"
        />

        <div
          class="flex flex-col flex-wrap w-full h-full gap-10 text-5xl pt-30 z-10"
          :class="{
            'justify-center': paginatedNames.length < linesPerColumn,
            'pb-20': paginatedNames.length !== linesPerColumn + 1,
            'pb-40': paginatedNames.length === linesPerColumn + 1
          }"
        >
          <div
            v-if="namesSubheading"
            v-html="slideText(namesSubheading, countWords(namesHeading))"
            class="leading-snug pb-4"
            :class="{
              'mt-10': card.title?.split('\n')?.length > 6
            }"
          />
          <div
            v-for="(name, index) in paginatedNames"
            :key="name.id"
            :class="{ 'slide-word': animate }"
            :style="wordDelayStyle(namesStaggerOffset + index)"
          >
            {{ name.name }}
          </div>
        </div>

        <!-- Spoken name overlay for "Side Only" Names cards -->
        <div
          v-if="card.display === DisplayType.SideOnly && displayName"
          class="absolute inset-0 flex items-center justify-center bg-black bg-opacity-75 z-20"
        >
          <Transition name="name-dissolve" mode="out-in">
            <h2 :key="displayName" class="text-8xl font-bold text-white text-center">
              {{ displayName }}
            </h2>
          </Transition>
        </div>
      </div>

      <!-- Unattended Card -->
      <div
        v-else-if="card.type === CardType.Unattended"
        :key="contentKey"
        class="flex flex-col h-full p-24 relative"
        :style="{ color: textColor }"
      >
        <div
          class="flex flex-col flex-wrap w-full h-full gap-10 text-5xl mt-6 pt-30 pb-20 z-10"
          :class="{
            'justify-center': paginatedUnattendedNames.length < linesPerColumn,
            'pb-20': paginatedUnattendedNames.length !== linesPerColumn + 1,
            'pb-40': paginatedUnattendedNames.length === linesPerColumn + 1
          }"
        >
          <div
            v-for="(name, index) in paginatedUnattendedNames"
            :key="name.id"
            :class="{ 'slide-word': animate }"
            :style="wordDelayStyle(index)"
          >
            {{ name.name }}
          </div>
        </div>
      </div>

      <!-- Image Card -->
      <div
        v-else-if="card.type === CardType.Image"
        :key="contentKey"
        class="flex items-center justify-center h-full relative"
      >
        <!-- Image content -->
        <img
          v-if="imageCardImageDataUrl"
          :src="imageCardImageDataUrl"
          alt="Full Screen Image"
          decoding="sync"
          class="absolute inset-0 object-cover w-full h-full"
          :class="{ 'slide-fade-in': animate }"
        />
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch, watchEffect } from 'vue'
import type { PropType } from 'vue'
import { CardType, DisplayType, type Card } from '../interfaces/Card'
import type { Name } from '../interfaces/Name'
import type { Config } from '../interfaces/Config'
import { filterNamesForCard, filterUnattendedNames } from '../../../shared/nameFilters'
import { getNamesPageSizes, paginateNames } from '../../../shared/namePagination'

// Import default assets
import defaultBg from '../../../../resources/bg.png'
import defaultBg2 from '../../../../resources/bg2.png'
import defaultLogo from '../../../../resources/logo.png'
import defaultLogoWhite from '../../../../resources/logo_white.png'

// Reference to the card DOM element
const cardElement = ref<HTMLElement | null>(null)
const cornerLogoElement = ref<HTMLImageElement | null>(null)
const blankLogoElement = ref<HTMLImageElement | null>(null)

const DEFAULT_TRANSITION_MS = 400
const linesPerColumn = 8

// Reactive refs to store loaded image data URLs
const backgroundImageDataUrl = ref<string | null>(null)
const namesBackgroundImageDataUrl = ref<string | null>(null)
const logoImageDataUrl = ref<string | null>(null)
const logoInvertedImageDataUrl = ref<string | null>(null)
const imageCardImageDataUrl = ref<string | null>(null)

const props = defineProps({
  card: {
    type: Object as PropType<Card>,
    required: true
  },
  names: {
    type: Array as PropType<Name[]>,
    default: () => []
  },
  config: {
    type: Object as PropType<Config>,
    default: null
  },
  zoom: {
    type: Number,
    default: 1
  },
  audioStatus: {
    type: Object,
    default: () => ({
      isPlaying: false,
      isPaused: false,
      currentIndex: 0,
      totalNames: 0,
      currentName: null
    })
  },
  lastSpokenName: {
    type: String,
    default: null
  },
  isMainScreen: {
    type: Boolean,
    default: false
  },
  isFromSideOnlyNamesCard: {
    type: Boolean,
    default: false
  },
  currentNamesPage: {
    type: Number,
    default: 0
  },
  currentUnattendedPage: {
    type: Number,
    default: 0
  },
  allCards: {
    type: Array as PropType<Card[]>,
    default: () => []
  },
  // Animate slide changes (enabled by the display windows when the setting is on)
  animate: {
    type: Boolean,
    default: false
  },
  // Index of the slide being shown, used to tell a slide change apart from a re-render
  slideIndex: {
    type: Number,
    default: -1
  }
})

// Filter names based on the card group, from, and until properties
const filteredNames = computed(() => {
  const distributeNames = props.config?.distributeNames ?? false
  return filterNamesForCard(props.names, props.card, props.allCards, distributeNames)
})

// Avoid a last page with just one or two names when the setting is enabled
const balanceNamesPages = computed(() => props.config?.balanceNamesPages ?? false)

// Paginated names for display
const paginatedNames = computed(() => {
  return paginateNames(filteredNames.value, props.currentNamesPage, balanceNamesPages.value)
})

// Total pages for names
const totalNamesPages = computed(() => {
  return getNamesPageSizes(filteredNames.value.length, balanceNamesPages.value).length
})

// Font size of the spoken name under the logo; 60px matches the old fixed text-6xl
const sideOnlyNameStyle = computed(() => {
  const size = Number(props.config?.audibleNames?.sideOnlyNameFontSize)
  const px = Number.isFinite(size) && size > 0 ? size : 60
  return { fontSize: `${px}px`, lineHeight: 1 }
})

// Compute the name to display on blank cards (main screen only)
const displayName = computed(() => {
  // Only show names on main screen AND only for "Side Only" Names cards converted to blank
  // AND only when the setting is enabled
  if (
    !props.isMainScreen ||
    !props.isFromSideOnlyNamesCard ||
    !props.config?.audibleNames?.showNamesOnSideOnly
  ) {
    return null
  }

  // Only show names when there's an active audio session (totalNames > 0)
  // This prevents names from showing when navigating back to slides with no active audio
  if (props.audioStatus.totalNames === 0) {
    return null
  }

  // If audio is currently playing, show the current name
  if (props.audioStatus.isPlaying && props.audioStatus.currentName) {
    return props.audioStatus.currentName
  }

  // If audio is paused and we have a last spoken name, keep showing it
  if (props.audioStatus.isPaused && props.lastSpokenName) {
    return props.lastSpokenName
  }

  // If audio has stopped but we have a last spoken name and there was an active session, keep showing it
  // This covers the case when the last name finishes and audio stops completely
  if (props.lastSpokenName) {
    return props.lastSpokenName
  }

  return null
})

// Unattended names
const unattendedNames = computed(() => {
  return filterUnattendedNames(props.names)
})

// Paginated unattended names for display
const paginatedUnattendedNames = computed(() => {
  return paginateNames(
    unattendedNames.value,
    props.currentUnattendedPage,
    balanceNamesPages.value
  )
})

// Total pages for unattended names
const totalUnattendedPages = computed(() => {
  return getNamesPageSizes(unattendedNames.value.length, balanceNamesPages.value).length
})

// Determine background color based on card type
const backgroundColor = computed(() => {
  if (props.card.type === CardType.Names || props.card.type === CardType.Unattended) {
    return props.config?.colors?.secondaryBackground || '#FFFFFF'
  } else {
    return props.config?.colors?.primaryBackground || '#061D9F'
  }
})

// Determine text color based on card type
const textColor = computed(() => {
  if (props.card.type === CardType.Names || props.card.type === CardType.Unattended) {
    return props.config?.colors?.secondaryText || '#061D9F'
  } else {
    return props.config?.colors?.primaryText || '#FFFFFF'
  }
})

// Helper function to determine if a color is dark
const isColorDark = (color: string): boolean => {
  // Handle hex colors
  if (color.startsWith('#')) {
    // Convert hex to RGB
    const r = parseInt(color.slice(1, 3), 16)
    const g = parseInt(color.slice(3, 5), 16)
    const b = parseInt(color.slice(5, 7), 16)
    // Calculate relative luminance
    // Formula: 0.299*R + 0.587*G + 0.114*B
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    return luminance < 0.5
  }
  // Default to false for non-hex colors or invalid values
  return false
}

// Function to load image from file path and convert to data URL
const loadImageAsDataUrl = async (filePath: string): Promise<string | null> => {
  if (!filePath) return null

  // If it's already a data URL or a bundled resource (starts with /)
  if (filePath.startsWith('data:') || filePath.startsWith('/@fs')) {
    return filePath
  }

  try {
    // Use the Electron API to load the image from file path
    const dataUrl = await window.api.loadImageAsDataUrl(filePath)
    return dataUrl
  } catch (error) {
    console.error('Error loading image:', error, filePath)
    return null
  }
}

// Function to load image card image from file path relative to Excel file
const loadImageCardImage = async (): Promise<void> => {
  if (props.card.type === CardType.Image && props.card.title) {
    try {
      // Load the image using the Electron API
      imageCardImageDataUrl.value = await loadImageAsDataUrl(props.card.title)
    } catch (error) {
      console.error('Error loading image card:', error, props.card.title)
      imageCardImageDataUrl.value = null
    }
  } else {
    imageCardImageDataUrl.value = null
  }
}

// Apply selected font to slides
const slideStyles = computed(() => {
  // Force the computed property to react to changes in props.config.fonts.slidesFont
  const fontName = props.config?.fonts?.slidesFont || 'TheWaveSans'

  return {
    fontFamily: fontName,
    // Apply with !important to override any other styles
    fontFamilyImportant: `${fontName} !important`
  }
})

// Computed properties for logo styling on blank cards
const blankCardLogoStyles = computed(() => {
  const maxSize = props.config?.assets?.maxLogoSize ?? 60
  const verticalOffset = props.isMainScreen ? (props.config?.assets?.logoVerticalPosition ?? 0) : 0

  return {
    maxHeight: `${maxSize}%`,
    maxWidth: `${maxSize}%`,
    marginTop: `${verticalOffset}px`
  }
})

// Computed properties for images that use the data URLs
const backgroundImageSrc = computed(() => {
  const defaultAssets = props.config?.assets?.useDefaultAssets
  if (backgroundImageDataUrl.value) {
    return backgroundImageDataUrl.value
  } else if (defaultAssets) {
    return defaultBg
  }
  return null
})

const namesBackgroundImageSrc = computed(() => {
  const defaultAssets = props.config?.assets?.useDefaultAssets
  if (namesBackgroundImageDataUrl.value) {
    return namesBackgroundImageDataUrl.value
  } else if (defaultAssets) {
    return defaultBg2
  }
  return null
})

const logoSrc = computed(() => {
  // Determine which logo to use based on background color
  const isDark =
    props.card.type === CardType.Names || props.card.type === CardType.Unattended
      ? isColorDark(props.config?.colors?.secondaryBackground || '#FFFFFF')
      : isColorDark(props.config?.colors?.primaryBackground || '#061D9F')

  // First try to use custom logos if they exist
  if (isDark && logoInvertedImageDataUrl.value) {
    return logoInvertedImageDataUrl.value
  } else if (logoImageDataUrl.value) {
    return logoImageDataUrl.value
  }

  // Fall back to default logos only if useDefaultAssets is enabled
  if (props.config?.assets?.useDefaultAssets) {
    return isDark ? defaultLogoWhite : defaultLogo
  }

  // Return null if no logo should be used
  return null
})

// The background actually shown for the current card type. Computed here (rather than
// branched in the template) so a single <img> element is reused across slide changes.
const cardBackgroundSrc = computed(() => {
  if (props.card.type === CardType.Image) {
    return null
  }
  if (props.card.type === CardType.Names || props.card.type === CardType.Unattended) {
    return namesBackgroundImageSrc.value || backgroundImageSrc.value
  }
  return backgroundImageSrc.value
})

// Card types that show the logo in the top-left corner (blank cards center it instead)
const showCornerLogo = computed(() => {
  return (
    props.card.type === CardType.Title ||
    props.card.type === CardType.Category ||
    props.card.type === CardType.Names ||
    props.card.type === CardType.Unattended
  )
})

const countWords = (text?: string | null): number => {
  return text ? text.split(/\s+/).filter(Boolean).length : 0
}

// The configured duration drives the whole transition: the outgoing slide fades out over it,
// the incoming slide waits that long so the two never overlap, then animates in over twice as
// long. The word stagger scales with it too, so the timing stays balanced at any duration.
const transitionDuration = computed(() => {
  return Math.max(props.config?.transitionDuration ?? DEFAULT_TRANSITION_MS, 0)
})
const contentEnterDelay = computed(() => transitionDuration.value)
const contentEnterDuration = computed(() => transitionDuration.value * 2)
const wordStagger = computed(() => transitionDuration.value / 12)
const maxWordStagger = computed(() => (transitionDuration.value * 2) / 3)

const wordDelay = (index: number): number => {
  const stagger = Math.min(index * wordStagger.value, maxWordStagger.value)
  return Math.round(contentEnterDelay.value + stagger)
}

const wordDelayStyle = (index: number): Record<string, string> | undefined => {
  if (!props.animate) return undefined
  return { animationDelay: `${wordDelay(index)}ms` }
}

// Renders slide text for v-html. Newlines always become <br />; while animating, each word is
// also wrapped in its own span so it can fade up separately, staggered from `startIndex`.
const slideText = (text?: string | null, startIndex = 0): string => {
  if (!text) return ''
  if (!props.animate) return text.replaceAll('\n', '<br />')

  let index = startIndex
  return text
    .split('\n')
    .map((line) =>
      line
        .split(/(\s+)/)
        .map((part) => {
          // Keep the whitespace runs as-is so words still wrap normally
          if (!part.trim()) return part
          const delay = wordDelay(index)
          index += 1
          return `<span class="slide-word" style="animation-delay: ${delay}ms">${part}</span>`
        })
        .join('')
    )
    .join('<br />')
}

// Content animates in when the slide (or the names page) actually changes. Re-rendering the
// same slide must not replay it: reloading the Excel file rebuilds the cards and rewrites the
// text, which creates fresh elements that would otherwise animate in again.
const enterToken = computed(() => {
  return `${props.slideIndex}-${props.currentNamesPage}-${props.currentUnattendedPage}`
})

const isEntering = ref(false)
let enterTimer: ReturnType<typeof setTimeout> | null = null

watch(
  enterToken,
  () => {
    if (!props.animate) return
    isEntering.value = true
    if (enterTimer) clearTimeout(enterTimer)
    enterTimer = setTimeout(
      () => {
        isEntering.value = false
        enterTimer = null
      },
      // The last word starts after the delay plus its stagger, then runs for the full duration
      contentEnterDelay.value + maxWordStagger.value + contentEnterDuration.value + 100
    )
  },
  // Runs before the re-render, so the class is in place as the new elements are created
  { flush: 'pre' }
)

onUnmounted(() => {
  if (enterTimer) clearTimeout(enterTimer)
})

// Key for the content crossfade: per slide while animating, per card type otherwise so
// same-type slides keep patching the existing elements in place.
const contentKey = computed(() => {
  return props.animate ? `${props.card.type}-${props.card.id}` : props.card.type
})

// Heading and sub-heading shown on a names card (the sub-heading falls back to the title
// when the card has a group, which is what puts the title above the list)
const namesHeading = computed(() => props.card.group || props.card.title || '')
const namesSubheading = computed(() => {
  if (props.card.subtitle) return props.card.subtitle
  if (props.card.group && props.card.title) return props.card.title
  return ''
})

// Names continue the stagger started by the heading above them
const namesStaggerOffset = computed(() => {
  return countWords(namesHeading.value) + countWords(namesSubheading.value)
})

// Where the logo sits for the current card type
const logoPlacement = computed(() => {
  if (props.card.type === CardType.Blank) return 'blank'
  if (showCornerLogo.value) return 'corner'
  return 'none'
})

const logoElementFor = (placement: string): HTMLImageElement | null => {
  if (placement === 'blank') return blankLogoElement.value
  if (placement === 'corner') return cornerLogoElement.value
  return null
}

let logoAnimation: Animation | null = null

// When the logo moves between the blank-card and corner positions, glide it from the old spot
// to the new one (FLIP: measure both rects, then animate away the difference). Runs before the
// DOM update so the old logo can still be measured.
watch(
  logoPlacement,
  async (next, previous) => {
    if (!props.animate) return

    const fromElement = logoElementFor(previous)
    if (!fromElement) return
    // The rect includes any glide still running, so interrupted slide changes carry on
    // from wherever the logo currently is
    const from = fromElement.getBoundingClientRect()

    await nextTick()

    logoAnimation?.cancel()
    logoAnimation = null

    const toElement = logoElementFor(next)
    if (!toElement) return

    // A logo that has not finished loading has no layout yet, which would measure as an
    // empty rect and drop the glide
    if (!toElement.complete) {
      await toElement.decode().catch(() => undefined)
      if (logoPlacement.value !== next) return
    }

    const to = toElement.getBoundingClientRect()
    if (!from.width || !to.width) return

    // Rects are in screen pixels; transforms inside the card are scaled by its zoom
    const zoom = props.zoom || 1
    const dx = (from.left - to.left) / zoom
    const dy = (from.top - to.top) / zoom
    const scale = from.width / to.width

    logoAnimation = toElement.animate(
      [
        { transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
        { transformOrigin: 'top left', transform: 'none' }
      ],
      {
        duration: transitionDuration.value,
        easing: 'cubic-bezier(0.65, 0, 0.35, 1)'
      }
    )
  },
  { flush: 'pre' }
)

// Load assets whenever their configured paths change. The monitor windows receive a brand
// new config object on every IPC update, so watching the paths themselves (instead of the
// config object) keeps each slide change from re-reading every image off disk.
watch(
  [
    () => props.config?.assets?.background,
    () => props.config?.assets?.backgroundNames,
    () => props.config?.assets?.logo,
    () => props.config?.assets?.logoInverted
  ],
  async ([background, backgroundNames, logo, logoInverted]) => {
    backgroundImageDataUrl.value = background ? await loadImageAsDataUrl(background) : null
    namesBackgroundImageDataUrl.value = backgroundNames
      ? await loadImageAsDataUrl(backgroundNames)
      : null
    logoImageDataUrl.value = logo ? await loadImageAsDataUrl(logo) : null
    logoInvertedImageDataUrl.value = logoInverted ? await loadImageAsDataUrl(logoInverted) : null
  },
  { immediate: true }
)

// Watch for changes in card type and title for Image cards
watchEffect(() => {
  if (props.card.type === CardType.Image) {
    loadImageCardImage()
  }
})

// Expose total pages to parent component
defineExpose({
  totalNamesPages,
  totalUnattendedPages
})
</script>

<style scoped>
/* Slide transitions (display windows only, see the `animate` prop) */
.slide-animated {
  transition: background-color var(--slide-transition-ms) ease-in-out;
}

/* The incoming slide is not faded as a whole: its words fade up individually (see
   .slide-word below). Only the outgoing slide fades, taken out of the flow so the two
   slides overlap while it does. */
.content-fade-leave-active {
  position: absolute;
  inset: 0;
  transition: opacity var(--slide-transition-ms) ease-in-out;
}

.content-fade-leave-to {
  opacity: 0;
}

/* :deep() so this also reaches the word spans rendered through v-html.
   The words stay inline-block (needed for the transform) for as long as the slide is shown,
   not only while they animate in: switching them back to inline when the animation ends
   re-lays out the line (text is shaped and kerned across inline spans but not across
   inline-block ones, and their boxes round differently), which nudges the text by a few
   pixels, most visibly on capital letters in large titles. */
.slide-animated :deep(.slide-word) {
  display: inline-block;
}

.slide-entering :deep(.slide-word) {
  animation: word-fade-up var(--content-enter-ms) cubic-bezier(0.22, 1, 0.36, 1) both;
}

@keyframes word-fade-up {
  from {
    opacity: 0;
    transform: translateY(0.35em);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

/* Full-screen images have no words to stagger, so they just fade in */
.slide-entering .slide-fade-in {
  animation: slide-fade-in var(--content-enter-ms) ease-in-out var(--content-enter-delay-ms) both;
}

@keyframes slide-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

/* The new background fades in on top of the old one, which stays fully visible
   underneath until the fade completes (avoids dipping to the background colour) */
.background-fade-enter-active {
  z-index: 1;
  transition: opacity var(--slide-transition-ms) ease-in-out;
}

.background-fade-enter-from {
  opacity: 0;
}

.background-fade-leave-active {
  transition: opacity 1ms linear var(--slide-transition-ms);
}

.background-fade-leave-to {
  opacity: 0;
}

/* Names share one grid cell, so a name arriving while the previous one is still fading out
   dissolves into it instead of being pushed onto a second line. The transition's out-in mode
   does not cover that on its own: Vue skips it whenever the change passes through an empty
   state, which is exactly what stopping playback and starting it again does. */
.name-stack {
  display: grid;
  place-items: center;
}

.name-stack > * {
  grid-area: 1 / 1;
}

/* Dissolve animation for name changes */
.name-dissolve-enter-active,
.name-dissolve-leave-active {
  transition: opacity 0.25s ease-in-out;
}

.name-dissolve-enter-from,
.name-dissolve-leave-to {
  opacity: 0;
}

.name-dissolve-enter-to,
.name-dissolve-leave-from {
  opacity: 1;
}
</style>
