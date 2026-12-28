# Releasing Homecoming

From "everything is merged" to "people can download it". Each step says what to run, what to look for, and how to undo it. You run these yourself, and only you type your passwords.

Two rules hold throughout:

- **Never force-push the public repository.** Everyone who built the app updates with `git pull --ff-only`, which a rewritten history breaks.
- **Never revoke the certificate** to tidy up. macOS stops opening every copy signed with it.

## Once: the certificate

You need a paid Apple Developer membership and Apple's command line tools (`xcode-select --install`). You don't need Xcode.

1. **Ask for it.** Open Keychain Access (Spotlight finds it), then Keychain Access → Certificate Assistant → Request a Certificate From a Certificate Authority… Enter your email and a name for the key, leave CA Email empty, choose **Saved to disk**, and save the `.certSigningRequest`. This also makes the private key, in your login keychain.
2. **Create it.** At [developer.apple.com/account](https://developer.apple.com/account/resources/certificates/list), go to Certificates → **+** → **Developer ID Application** (not Installer). Only the account's holder can. If it asks for a Profile Type, choose **G2 Sub-CA**: the older one expires on February 1, 2027. Upload the request, then download the `.cer`.
3. **Install it.** Double-click the `.cer`, and choose the **login** keychain if asked.
4. **Check it:**

   ```bash
   security find-identity -v -p codesigning
   ```

   Look for `"Developer ID Application: Your Name (TEAMID)"` and `1 valid identities found`. If it's missing or not valid, Apple's intermediate certificate isn't on this Mac: download [DeveloperIDG2CA.cer](https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer) from Apple, double-click it, and check again.
5. **Back it up.** In Keychain Access → My Certificates, right-click it → Export, as a `.p12` with a password, and keep that somewhere safe. The private key exists only on this Mac, and Update only takes a copy signed by the same team.

To undo: delete the certificate and its key from Keychain Access. An unused certificate at Apple does no harm.

## Once: the notary login

1. At [account.apple.com](https://account.apple.com), go to Sign-In and Security → App-Specific Passwords, and make one named `Homecoming notary`.
2. Save it in your keychain as `homecoming`, the name the build looks for. It asks for that password:

   ```bash
   xcrun notarytool store-credentials homecoming --apple-id YOUR_APPLE_ID --team-id TEAMID
   ```

   Look for `Success. Credentials validated.` If it's refused, sign in at developer.apple.com and accept any new agreement.

To undo: revoke the app-specific password at account.apple.com.

## Each release

In short, from a checkout of private `main`, once everything is merged there and pushed:

```bash
python3 desktop/scripts/publish_release.py --quick --into ~/Developer/homecoming-release
cd ~/Developer/homecoming-release/desktop
npm run package -- --release
#   now draft the release on GitHub with the three files (step 3)
git push origin main    # the public repository's
#   now publish the draft (step 4)
```

### 1. Get the public commit ready

```bash
python3 desktop/scripts/publish_release.py --quick --into ~/Developer/homecoming-release
```

It copies the release's files over a fresh clone of the public repository, checks them for personal data, runs the tests and commits. It never pushes. Without `--quick` it runs the app's own tests too, which take much longer.

It worked if it ends with `Ready: Homecoming X.Y.Z`. If it stops, it says why, and nothing was published. To read what's going out: `git -C ~/Developer/homecoming-release show --stat`.

To undo: delete `~/Developer/homecoming-release`. Do that before running it again, too.

### 2. Build it, signed and notarized

```bash
cd ~/Developer/homecoming-release/desktop
npm run package -- --release
```

Always in that clone: the app carries its own source, so it refuses to build a release anywhere else.

First it looks for all it needs: the certificate, the notary login, nothing uncommitted, the version in `CHANGELOG.md`, and 4 GB free. Something missing is listed under `Not ready to build the release`, and nothing is built. Add `--check` to only look.

macOS then asks to use the key. Enter your Mac's password and choose **Always Allow**, or it asks for every file in the app. Apple usually answers in a few minutes, twice: once for the app, once for the `.dmg`.

It worked if it ends with this, and three files:

```
Ready: Homecoming X.Y.Z, signed, notarized and checked. For its GitHub release, vX.Y.Z:
```

By then it has checked the signature, the notarization and the stapled tickets. To look for yourself, in `release/`:

| Command | It should say |
|---|---|
| `codesign --verify --deep --strict -vv Homecoming.app` | `valid on disk`, `satisfies its Designated Requirement` |
| `spctl -a -vv Homecoming.app` | `accepted`, `source=Notarized Developer ID` |
| `spctl -a -vv -t open --context context:primary-signature Homecoming.dmg` | the same |
| `xcrun stapler validate Homecoming.dmg` | `The validate action worked!` |

If Apple doesn't accept it, its reasons are printed. Fix them in private `main`, and start again from step 1. If it couldn't be reached, run the same command again.

To undo: delete `release/`.

### 3. Draft the release on GitHub

At [github.com/benshi34/homecoming/releases/new](https://github.com/benshi34/homecoming/releases/new):

1. Under Choose a tag, type `vX.Y.Z` and click Create new tag. The `v` matters: Update's link has it. Target `main`.
2. Title it `Homecoming X.Y.Z`, and paste this version's section of `CHANGELOG.md`.
3. Attach the three files from `release/`, with their names unchanged.
4. Leave Set as a pre-release off, and keep Set as the latest release on.
5. Click **Save draft**. Nobody else sees it yet.

Then download `Homecoming.dmg` from the draft in your browser, and open it the way anyone would. macOS should say only that it was downloaded from the internet and that Apple checked it. Drag it into Applications and open it.

The first signed copy you open turns off Full Disk Access for one you built yourself: they have the same name and different signatures. Turn it on again once. Signed updates keep it.

To undo: delete the draft.

### 4. Push, then publish right away

The push tells everyone who built the app that there's a new version. Downloaded copies offer it once the release is published.

```bash
git -C ~/Developer/homecoming-release push origin main
```

If the push is refused, someone changed the public repository meanwhile. Start again from step 1.

Then open the draft on GitHub and click **Publish release**.

To undo the push: `git revert` the commit, and push that. To undo the release: see below.

### 5. Check what people get

```bash
curl -sL https://github.com/benshi34/homecoming/releases/latest/download/Homecoming.dmg | shasum -a 256
shasum -a 256 ~/Developer/homecoming-release/desktop/release/Homecoming.dmg
curl -sL https://github.com/benshi34/homecoming/releases/latest/download/Homecoming-update.json
```

The two sums should match, and the last should name the new version. On the website, click Download. Its link should be the first address above, which always gives the latest release (`src/data/homecoming-download.js` in the website's repository).

From the second signed release on, also try Update in a copy of the one before.

## If a release is bad

Fix it and release the next number. Update never goes back to an older version, so that's the only way to reach people who have it.

Until then, stop new downloads: edit the release on GitHub, and check **Set as a pre-release**. The website's link and Update then give the release before it. If there isn't one, the link leads nowhere, so take the button off the website too.
