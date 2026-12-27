<p align="center">
  <img src="assets/brand/logo.png" alt="MacleanFy" width="520">
</p>

<p align="center">
  An open source Mac cleaner with a graphical interface.<br>
  <a href="https://macleanfy.com/en">macleanfy.com</a> · <a href="README.pt-BR.md">Português</a>
</p>

<p align="center">
  <a href="docs/video/macleanfy-en.mp4"><img src="docs/video/poster-en.jpg" alt="Watch the MacleanFy video" width="100%"></a><br>
  <a href="docs/video/macleanfy-en.mp4">▶ Watch the video (1 min)</a>
</p>

## Based on mac-cleaner-cli

MacleanFy is based on **[guhcostan/mac-cleaner-cli](https://github.com/guhcostan/mac-cleaner-cli)**,
a terminal tool released under the MIT license. The scanners and safety rules come from it;
MacleanFy adds the graphical interface. [NOTICE.md](NOTICE.md) lists what was copied, what
changed and what is new.

If you prefer the terminal, use the original project.

## Install

Download the installer from the [latest release](https://github.com/Meigston/MacleanFy/releases/latest):

| Your Mac | Installer |
| --- | --- |
| Apple Silicon (M1 or later) | **[MacleanFy-arm64.dmg](https://github.com/Meigston/MacleanFy/releases/latest/download/MacleanFy-arm64.dmg)** |
| Intel | **[MacleanFy-x64.dmg](https://github.com/Meigston/MacleanFy/releases/latest/download/MacleanFy-x64.dmg)** |

Not sure? Open the Apple menu → **About This Mac**: a "Chip" line means Apple Silicon, a
"Processor" line means Intel. Requires macOS 12 or later.

1. Open the `.dmg` and drag MacleanFy to the Applications folder.
2. Open MacleanFy. The installer is signed and notarized by Apple: the first time, macOS
   only asks you to confirm opening an app downloaded from the internet.
3. For the scan to see the Trash, Mail and Safari, grant [Full Disk Access](#full-disk-access).

The release page lists the SHA-256 of each installer. To check your download:

```bash
shasum -a 256 ~/Downloads/MacleanFy-arm64.dmg
```

## What it does

**Overview.** Disk health, with the free space in view, reclaimable space by group, what you
have freed so far and recommendations on what to clean first.

**Performance.** Processor per core, memory and memory pressure, swap, disk, network and
battery, refreshing every 2 seconds, and where the memory goes: each app with its processes
added up, which open to show each one, and a button to quit. The app gets a request to quit,
like its Quit menu, and if anything is unsaved it usually asks before closing. That list is
read every 5 seconds and can be sorted by memory or by processor. The diagnosis points out why
your Mac may be slow: memory at its limit, heavy swap, processor busy for minutes, a process
stuck in a loop, Spotlight indexing, a hot Mac, too many days without a restart. The
diagnosis only points; quitting always asks for confirmation.
Further down, what opens on its own: the apps under "Open at Login" and third-party
background items, with when each one runs and the broken ones, which point to programs that
no longer exist. The ones that open on their own have a switch to turn them off, only in your
account and from your next login; system services, which need the administrator password,
open Login Items in Settings. The "Open at Login" apps only show up after you let MacleanFy
control System Events, which macOS asks about once.

**Cleaning.** Twenty-one categories in five groups. Each one shows its risk level, and you can
open a category to pick item by item.

| Group | Categories |
| --- | --- |
| System junk | app caches, logs, temporary files, language files, orphaned launch agents, leftovers from removed apps |
| Development | npm/Yarn/pnpm/pip/Gradle/Cargo/CocoaPods/NuGet/Xcode caches, Homebrew, Docker, stale `node_modules`, iOS simulators and Android emulators (each with its size, system version and when it was last opened), build caches inside projects and agent worktrees (Angular, Next.js, Nx, Turborepo, Parcel, Vite), what older versions of JetBrains IDEs and Android Studio left behind |
| Storage | Trash, old downloads, installers of apps already installed, iOS backups, Mail attachments, duplicate files |
| Browsers | Chrome, Safari, Firefox and Arc caches |
| Large files | files over 500 MB in Downloads and Documents |

**Disk space.** The health card on the Overview opens the whole disk in one bar: what belongs
to macOS and can't be changed (system, startup and recovery, virtual memory, system files),
what macOS protects and won't let the app identify, and what is yours, with your home folder
in slices and the numbers adding up to the whole disk. The system part comes from the APFS
volumes, right away and without a password. Below it, your home folder is shown folder by
folder, largest first; you can show any item in Finder or move it to the Trash, except the
top-level folders of your account and Library and anything inside the Photos library.

**Uninstaller.** Lists applications with the size of the app and of the files it left in
your Library, and moves everything to the Trash.

**Maintenance.** Flush the DNS cache and delete local Time Machine snapshots, most of the
purgeable space.

**Updates.** The app checks the project's releases on GitHub when it opens and once a day,
without sending any of your data. When there is a new version it tells you; it only
downloads if you ask, and installs on restart. You can check right away under *About &
settings*.

## AI agents (MCP)

Claude Code, Claude Desktop and other MCP clients can scan and clean the Mac through
MacleanFy, with the same scanners and safety rules as the app. Nothing is deleted until you
click **Delete** in the approval window MacleanFy brings up. Connect it once:

```bash
claude mcp add --scope user macleanfy -- "/Applications/MacleanFy.app/Contents/Resources/bin/macleanfy-mcp"
```

The About page shows the command with a copy button. [docs/mcp.md](docs/mcp.md) has the tools,
the design and the `limpeza-inteligente` (smart cleanup) prompt.

## Safety

A cleaner deletes files. These are the guards:

- **Scanning only reads.** Nothing is deleted before you review the list and confirm.
- **Only safe categories are pre-selected.** Moderate and risky ones wait for your choice.
  So does Docker: each ticked item cleans only its own kind (build cache, unused images or
  stopped containers), and volumes are never touched.
- **Risky items ask for an extra confirmation**, and the dialog shows the warning for each.
- **You can do a dry run.** It walks through everything without deleting.
- **System paths are off limits.** `/System`, `/usr`, `/bin`, `/etc` and the like are
  refused on removal and never even listed.
- **Temporary files in use are left alone.** Only what has been idle for over a day is
  offered; sockets and folders with recent activity never are.
- **The interface does not dictate paths.** The process that deletes only accepts what the
  last scan returned. The interface runs isolated, with no access to Node or the disk.
- **Uninstalling is reversible.** Apps go to the Trash.
- **Quitting asks first and only covers what is yours.** The app gets a request to quit, like
  its Quit menu, and usually asks about unsaved work; quitting a process that isn't the app
  itself sends the termination signal. Force quit only shows up when the request wasn't
  enough. macOS processes, other users' processes, terminal shells and MacleanFy itself have
  no button. The process that quits them only accepts what the last reading showed, checked
  again right before.

Cleaning a category **is permanent**: files do not go through the Trash.

## Running from source

Requirements: macOS 12 or later, Node 22 and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/Meigston/MacleanFy.git
cd MacleanFy
pnpm install
pnpm dev
```

### Building the installer

```bash
pnpm dist
```

For each architecture, `dist/` gets the installer people download and the package the
installed app uses to update itself:

| File | For |
| --- | --- |
| `MacleanFy-arm64.dmg` and `MacleanFy-arm64.zip` | Apple Silicon Macs (M1 or later) |
| `MacleanFy-x64.dmg` and `MacleanFy-x64.zip` | Intel Macs |
| `latest-mac.yml` | tells the app which version is new and the SHA-512 of each `.zip` |

Without a certificate the build is ad-hoc signed: it opens right away on the Mac that
compiled it, and on any other Mac macOS blocks the first launch. To allow it, open **System
Settings → Privacy & Security** and click **Open Anyway**, or run
`xattr -dr com.apple.quarantine /Applications/MacleanFy.app`. The published installers are
signed and notarized.

### Signing and notarizing

To distribute it, the installer needs a *Developer ID Application* certificate and Apple
notarization. With the certificate in your Keychain, `pnpm dist` signs and notarizes both
the app and the `.dmg`:

```bash
export CSC_NAME="Your Name (TEAMID)"
export APPLE_API_KEY=/path/to/AuthKey_XXXXXXXXXX.p8
export APPLE_API_KEY_ID=XXXXXXXXXX
export APPLE_API_ISSUER=00000000-0000-0000-0000-000000000000
pnpm dist
```

Instead of the API key you can use a `notarytool` profile (`APPLE_KEYCHAIN_PROFILE`) or
`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. None of these credentials
belong in the repository.

### Publishing a version

The installed app updates itself from the GitHub releases, so a version only reaches people
who already use MacleanFy if the release carries the `.zip` files and `latest-mac.yml`.
After bumping the version in `package.json` and running the signed `pnpm dist`:

```bash
git tag v0.0.0 && git push origin v0.0.0
gh release create v0.0.0 --verify-tag dist/MacleanFy-*.dmg dist/MacleanFy-*.zip \
  dist/MacleanFy-*.zip.blockmap dist/latest-mac.yml
```

An update is only accepted with the same *Developer ID* signature as the installed app: an
ad-hoc build, or one signed with another certificate, is refused by macOS.

### Full Disk Access

Without it macOS hides the Trash, Mail and Safari, and the scan shows those categories as
empty. Grant it in **System Settings → Privacy & Security → Full Disk Access** — the app has
a shortcut under *About & settings*. In development the permission applies to the terminal
you ran `pnpm dev` from.

## Project layout

```
src/
  core/       engine: scanners, safety rules and uninstall (derived from mac-cleaner-cli)
  main/       Electron main process: scanning, cleaning, history and system
  preload/    the only bridge between the interface and the main process
  shared/     the contract of that bridge
  renderer/   the React interface
  mcp/        the macleanfy-mcp server for AI agents (docs/mcp.md)
skills/       the smart cleanup skill for AI agents
site/         the macleanfy.com page, static and dependency-free (`pnpm site:build`)
```

The interface ships in Portuguese (Brazil) and English, following the system language.

## Support the project

MacleanFy is free and open source. If it helped you, a contribution keeps the project going.
In the app, the same options are on the **Support** screen.

### 🌎 Stripe — outside Brazil

**[Contribute through Stripe](https://donate.stripe.com/cNidR81zYdGPfZngEVgUM00)**: you choose the amount and pay in US dollars by card,
Apple Pay or Google Pay.

### 🇧🇷 Pix — Brazil only

To Meigston da Silva Ramos. Open your bank app, choose to pay with Pix and point the camera at
one of the QR codes, or paste a code under *Pix copia e cola*.

| R$ 10.00 | Another amount |
| :---: | :---: |
| <img src="assets/support/pix-qr-fixed.svg" width="200" alt="Pix QR code for R$ 10.00"> | <img src="assets/support/pix-qr-open.svg" width="200" alt="Pix QR code for any amount"> |

Pix code for R$ 10.00:

```
00020126580014BR.GOV.BCB.PIX01363da966f1-bd8d-488e-89a9-faadb0e5b63a520400005303986540510.005802BR5923Meigston da Silva Ramos6009SAO PAULO62140510wgZQvZ2KYU6304BF83
```

Pix code for another amount, which you choose in your bank app:

```
00020126580014BR.GOV.BCB.PIX01363da966f1-bd8d-488e-89a9-faadb0e5b63a5204000053039865802BR5923Meigston da Silva Ramos6009SAO PAULO62070503***63042E26
```

## License

[MIT](LICENSE), © 2026 [Meigston Ramos](https://www.linkedin.com/in/meigston/). Parts of the
code come from mac-cleaner-cli, also MIT — see [NOTICE.md](NOTICE.md).

MacleanFy deletes files. It is provided without warranty: review the list before confirming
and keep a backup of what matters.
