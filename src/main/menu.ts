import { Menu, app, dialog, BrowserWindow } from 'electron'
import { is } from '@electron-toolkit/utils'
import { join } from 'path'
import { Data } from './interfaces/Data'
import { editExcelFile } from './utils/excelEditor'
import { audioManager } from './utils/audioManager'
import { dialogDirectory, rememberDialogPath } from './utils/dialogPaths'
import { attendance, ATTENDANCE_ALERT_MENU_ID, ATTENDANCE_MENU_ID } from './attendance/manager'

// Function to update the checked state of the Freeze Output menu item
export function updateFreezeState(isChecked: boolean): void {
  const menu = Menu.getApplicationMenu()
  if (!menu) return

  // Find the Actions menu
  const actionsMenu = menu.items.find((item) => item.label === 'Actions')
  if (!actionsMenu || !actionsMenu.submenu) return

  // Find the Freeze Output menu item and update its checked state
  const freeze = actionsMenu.submenu.items.find((item) => item.label === 'Freeze Output')
  if (freeze) {
    freeze.checked = isChecked
  }
}

// Function to update the checked state of the Black Out Screens menu item
export function updateBlackOutState(isChecked: boolean): void {
  const menu = Menu.getApplicationMenu()
  if (!menu) return

  // Find the Actions menu
  const actionsMenu = menu.items.find((item) => item.label === 'Actions')
  if (!actionsMenu || !actionsMenu.submenu) return

  // Find the Black Out Screens menu item and update its checked state
  const blackOut = actionsMenu.submenu.items.find((item) => item.label === 'Black Out Screens')
  if (blackOut) {
    blackOut.checked = isChecked
  }
}

// Function to update the checked state of the Auto Playback menu item
export function updateAutoPlaybackState(isChecked: boolean): void {
  const menu = Menu.getApplicationMenu()
  if (!menu) return

  // Find the Actions menu
  const actionsMenu = menu.items.find((item) => item.label === 'Actions')
  if (!actionsMenu || !actionsMenu.submenu) return

  // Find the Auto Playback menu item and update its checked state
  const autoPlayback = actionsMenu.submenu.items.find((item) => item.label === 'Auto Playback')
  if (autoPlayback) {
    autoPlayback.checked = isChecked
  }
}

// Function to update the checked state of the Enable Audible Names menu item
export function updateAudibleNamesState(isChecked: boolean): void {
  const menu = Menu.getApplicationMenu()
  if (!menu) return

  // Find the Actions menu
  const actionsMenu = menu.items.find((item) => item.label === 'Actions')
  if (!actionsMenu || !actionsMenu.submenu) return

  // Find the Enable Audible Names menu item and update its checked state
  const audibleNames = actionsMenu.submenu.items.find(
    (item) => item.label === 'Enable Audible Names'
  )
  if (audibleNames) {
    audibleNames.checked = isChecked
  }
}

// Create application menu with Actions menu
let aboutWindow: BrowserWindow | null = null

// About window with app and developer info
function createAboutWindow(parent: BrowserWindow | null): void {
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.focus()
    return
  }

  aboutWindow = new BrowserWindow({
    width: 360,
    height: 470,
    title: 'About DualPresenter',
    // macOS 27.2 stutters while dragging child windows, so the About window is standalone there
    // TODO: restore `parent: parent || undefined` on all platforms once Apple fixes this
    ...(process.platform !== 'darwin' ? { parent: parent || undefined } : {}),
    resizable: false,
    fullscreenable: false,
    minimizable: false,
    maximizable: false,
    show: false,
    backgroundColor: '#1c1c1e',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      sandbox: false
    }
  })

  aboutWindow.setMenu(null)
  aboutWindow.on('ready-to-show', () => aboutWindow?.show())
  aboutWindow.on('closed', () => {
    aboutWindow = null
  })

  const query = `?version=${encodeURIComponent(app.getVersion())}`
  const aboutUrl =
    is.dev && process.env['ELECTRON_RENDERER_URL']
      ? `${process.env['ELECTRON_RENDERER_URL']}/#/about${query}`
      : `file://${join(__dirname, '../renderer/index.html')}#/about${query}`

  aboutWindow.loadURL(aboutUrl)
}

export function createApplicationMenu(
  data: Data,
  mainWindow: BrowserWindow | null,
  loadData: () => void,
  closeExcelFile: () => void,
  createSettingsWindow: () => void,
  createExcelStructureWindow: () => void,
  updateDisplayWindows: () => void,
  sendData: () => void,
  config: any,
  autoUpdater: any,
  preloadCurrentCardAudio: () => void
): void {
  // Get the default application menu first
  const defaultMenu = Menu.getApplicationMenu() || Menu.buildFromTemplate([])

  // Create our custom File menu - different for macOS vs Windows/Linux
  const customFileMenu: Electron.MenuItemConstructorOptions = {
    label: 'File',
    submenu: [
      {
        label: 'Open Excel File...',
        accelerator: 'CmdOrCtrl+O',
        click: () => {
          // Open file dialog directly from the main process
          const filePath = dialog.showOpenDialogSync({
            title: 'Select Excel File',
            defaultPath: dialogDirectory(data),
            properties: ['openFile'],
            filters: [{ name: 'Excel Files', extensions: ['xls', 'xlsx', 'xlsm'] }]
          })?.[0]

          if (filePath) {
            data.state.excelPath = filePath
            config.set('state.excelPath', filePath)
            rememberDialogPath(data, filePath)
            // Set currentSlideIndex to 0 when opening a new Excel file
            data.state.currentSlideIndex = 0
            config.set('state.currentSlideIndex', 0)
            loadData()

            // Recreate the application menu to update the "Close Excel File" enabled state
            createApplicationMenu(
              data,
              mainWindow,
              loadData,
              closeExcelFile,
              createSettingsWindow,
              createExcelStructureWindow,
              updateDisplayWindows,
              sendData,
              config,
              autoUpdater,
              preloadCurrentCardAudio
            )
          }
        }
      },
      {
        label: 'Edit Excel File',
        accelerator: 'CmdOrCtrl+E',
        enabled: !!data.state.excelPath,
        click: () => editExcelFile(data)
      },
      {
        label: 'Close Excel File',
        accelerator: 'CmdOrCtrl+W',
        // Kept enabled so ⌘W also reaches the other windows when no Excel is loaded
        enabled: true,
        click: () => {
          // ⌘W in Settings, Live Attendance, About or Excel Structure closes that window. The main
          // window and the always-on-top display windows close the Excel file as before.
          const focused = BrowserWindow.getFocusedWindow()
          if (focused && focused !== mainWindow && !focused.isAlwaysOnTop()) {
            focused.close()
            return
          }
          closeExcelFile()
        }
      },
      {
        label: 'Reload Data',
        accelerator: 'CmdOrCtrl+R',
        enabled: data.cards.length > 0, // Disable when no Excel is loaded
        click: () => {
          // Call loadData directly
          loadData()
        }
      },
      { type: 'separator' },
      // Only show these items in File menu for Windows/Linux, not for macOS
      ...(process.platform !== 'darwin'
        ? [
            {
              label: 'Check for Updates',
              click: () => {
                if (mainWindow && !mainWindow.isDestroyed()) {
                  mainWindow.webContents.send('update-status', { status: 'checking' })
                }
                autoUpdater.checkForUpdatesAndNotify().catch((err: Error) => {
                  console.error('Error checking for updates:', err)

                  if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('update-status', {
                      status: 'error',
                      error: err.message
                    })
                  }
                })
              }
            },
            { type: 'separator' },
            {
              label: 'Settings',
              accelerator: 'Ctrl+,',
              click: () => {
                createSettingsWindow()
              }
            }
          ]
        : []),
      { type: 'separator' },
      ...(process.platform !== 'darwin' ? [{ role: 'quit' }] : [])
    ]
  }

  // Create our custom Actions menu
  const actionsMenu: Electron.MenuItemConstructorOptions = {
    label: 'Actions',
    submenu: [
      {
        label: 'Freeze Output',
        accelerator: 'CommandOrControl+Shift+F',
        type: 'checkbox',
        checked: data.state.freezeMonitors,
        enabled: data.cards.length > 0, // Disable when no Excel is loaded
        click: () => {
          data.state.freezeMonitors = !data.state.freezeMonitors
          config.set('state.freezeMonitors', data.state.freezeMonitors)

          // Store the current slide index when freezing, clear it when unfreezing
          if (data.state.freezeMonitors) {
            data.state.frozenSlideIndex = data.state.currentSlideIndex
            config.set('state.frozenSlideIndex', data.state.frozenSlideIndex)
          } else {
            data.state.frozenSlideIndex = null
            config.set('state.frozenSlideIndex', null)
          }

          // Update menu item checked state
          updateFreezeState(data.state.freezeMonitors)

          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('data-updated', data)
          }

          if (!data.state.freezeMonitors) {
            updateDisplayWindows()
          }
        }
      },
      {
        label: 'Black Out Screens',
        accelerator: 'CommandOrControl+B',
        type: 'checkbox',
        checked: data.state.blackOutScreens,
        enabled: data.cards.length > 0, // Disable when no Excel is loaded
        click: () => {
          // Use the same IPC message that the renderer button uses
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('toggle-black-out')
          }
        }
      },
      {
        label: 'Flip Screens',
        accelerator: 'CommandOrControl+Shift+X',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('flip-screens')
          }
        }
      },
      {
        label: 'Enable Audible Names',
        accelerator: 'CommandOrControl+Shift+A',
        type: 'checkbox',
        checked: data.config.audibleNames.enabled,
        click: () => {
          data.config.audibleNames.enabled = !data.config.audibleNames.enabled
          config.set('config.audibleNames.enabled', data.config.audibleNames.enabled)

          // Update menu item checked state
          updateAudibleNamesState(data.config.audibleNames.enabled)

          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('data-updated', data)
          }
        }
      },
      {
        label: 'Play/Stop Audible Names',
        accelerator: 'CommandOrControl+P',
        enabled: data.cards.length > 0, // Disable when no Excel is loaded
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('toggle-audio-playback')
          }
        }
      },
      {
        label: 'Reload Voice-Over Files',
        click: () => void audioManager.reloadAudioFiles()
      },
      {
        label: 'Auto Playback',
        accelerator: 'CommandOrControl+Shift+P',
        type: 'checkbox',
        checked: data.config.audibleNames.autoPlayback,
        click: () => {
          data.config.audibleNames.autoPlayback = !data.config.audibleNames.autoPlayback
          config.set('config.audibleNames.autoPlayback', data.config.audibleNames.autoPlayback)

          // Update menu item checked state
          updateAutoPlaybackState(data.config.audibleNames.autoPlayback)

          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('data-updated', data)
          }
        }
      },
      { type: 'separator' },
      {
        // Always opens the window; the server is started and stopped there
        id: ATTENDANCE_MENU_ID,
        label: 'Live Attendance…',
        accelerator: 'CommandOrControl+Shift+L',
        click: () => attendance.showWindow()
      },
      { type: 'separator' },
      {
        label: 'Previous Slide',
        accelerator: 'Left',
        click: () => {
          if (data.state.currentSlideIndex > 0) {
            data.state.currentSlideIndex--
            config.set('state.currentSlideIndex', data.state.currentSlideIndex)
            sendData()
            updateDisplayWindows()
            preloadCurrentCardAudio()
          }
        }
      },
      {
        label: 'Next Slide',
        accelerator: 'Right',
        click: () => {
          if (data.state.currentSlideIndex < data.cards.length - 1) {
            data.state.currentSlideIndex++
            config.set('state.currentSlideIndex', data.state.currentSlideIndex)
            sendData()
            updateDisplayWindows()
            preloadCurrentCardAudio()
          }
        }
      }
    ]
  }

  // Extract all existing menus from the defaultMenu
  const defaultMenus = Array.from(defaultMenu.items)
  const menuTemplate: Electron.MenuItemConstructorOptions[] = []

  // Special handling for macOS app menu (must be first)
  if (process.platform === 'darwin') {
    // For macOS, we create a custom app menu with our additional items
    menuTemplate.push({
      label: 'DualPresenter',
      submenu: [
        {
          label: 'About DualPresenter',
          click: () => createAboutWindow(mainWindow)
        },
        { type: 'separator' },
        {
          label: 'Check for Updates',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('update-status', { status: 'checking' })
            }
            autoUpdater.checkForUpdatesAndNotify().catch((err: Error) => {
              console.error('Error checking for updates:', err)

              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('update-status', {
                  status: 'error',
                  error: err.message
                })
              }
            })
          }
        },
        { type: 'separator' },
        {
          label: 'Settings',
          accelerator: 'Cmd+,',
          click: () => {
            createSettingsWindow()
          }
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: 'Hide DualPresenter' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit DualPresenter' }
      ]
    })
  }

  // Add our customized File menu
  menuTemplate.push(customFileMenu)

  // Add the rest of the default menus except File (which we replaced),
  // and also skip any duplicate Actions or Navigation menus
  for (const menuItem of defaultMenus) {
    const label = menuItem.label || ''

    // Skip the app menu (already added for macOS), our custom menus, and any empty menus.
    // The menu is rebuilt from the current one (e.g. after opening a file), so our own app
    // and Help menus show up here too and would otherwise be added again.
    if (
      label !== app.name &&
      label !== 'DualPresenter' &&
      label !== 'Help' &&
      label !== 'File' &&
      label !== 'Actions' &&
      label !== 'Navigation' &&
      menuItem.id !== ATTENDANCE_ALERT_MENU_ID &&
      menuItem.submenu
    ) {
      menuTemplate.push(menuItem)
    }
  }

  // Add our custom Actions and Navigation menus
  menuTemplate.push(actionsMenu)

  // Finally, for Windows/Linux, add standard Window and Help menus if they don't exist
  if (process.platform !== 'darwin') {
    const hasWindowMenu = menuTemplate.some(
      (item) => item.role === 'windowMenu' || item.label === 'Window'
    )

    if (!hasWindowMenu) {
      menuTemplate.push({
        label: 'Window',
        submenu: [
          { role: 'minimize' },
          { role: 'zoom' },
          { type: 'separator' },
          { role: 'close' },
          { type: 'separator' }
        ]
      })
    }
  }

  // Help menu, added last so it ends up at the end of the menu bar
  const helpMenu: Electron.MenuItemConstructorOptions = {
    label: 'Help',
    submenu: [
      {
        label: 'Excel File Structure',
        click: () => {
          createExcelStructureWindow()
        }
      },
      ...(process.platform !== 'darwin'
        ? [
            { type: 'separator' as const },
            {
              label: 'About DualPresenter',
              click: () => createAboutWindow(mainWindow)
            }
          ]
        : [])
    ]
  }

  // Remove view menu when not running in dev mode
  const viewMenuIndex = menuTemplate.findIndex((item) => item.label === 'View')
  if (viewMenuIndex !== -1 && !is.dev) {
    menuTemplate.splice(viewMenuIndex, 1)
  }

  menuTemplate.push(helpMenu)

  // Warning at the end of the menu bar while attendance changes wait to be made in the Excel by
  // hand (it was open in Excel, or the write failed)
  const pending = attendance.pendingOperator()
  if (pending > 0) {
    menuTemplate.push({
      id: ATTENDANCE_ALERT_MENU_ID,
      label: `⚠️ ${pending} Attendance`,
      submenu: [
        {
          label: `${pending} change${pending === 1 ? '' : 's'} to make in the Excel by hand`,
          enabled: false
        },
        { type: 'separator' },
        { label: 'Open Live Attendance…', click: () => attendance.showWindow() }
      ]
    })
  }

  // Build and set the application menu
  const menu = Menu.buildFromTemplate(menuTemplate)
  Menu.setApplicationMenu(menu)
}
