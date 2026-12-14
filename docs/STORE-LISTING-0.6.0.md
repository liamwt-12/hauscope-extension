# Hauscope for Chrome 0.6.0: store listing and disclosure drafts

**Status:** draft for Liam, 14 December 2026. Nothing has been submitted or changed on the store.
**Replaces:** the live 0.4.0 listing (read from the public store page on 14 Dec 2026).

**Why it must change:**
- the live text says "No personal data is collected". That stops being true once someone signs in, saves or asks Alan;
- it says the panel "appears automatically on the right side of the page", and lists a "Collapsible panel";
- it uses em dashes, and calls the figure a "Fair value estimate".

---

## 1. Short description (132 characters at most)

> Open any Rightmove listing and see what the real sales nearby say it's worth, in a panel beside the page.

(Unchanged: 104 characters, still true.)

## 2. Detailed description

> The estate agent knows what nearby homes really sold for. Now you do too.
>
> Open any home for sale on Rightmove and click the Hauscope icon. A panel opens beside the page and shows:
>
> • What the real sales nearby say it's worth, from Land Registry sold prices
> • How far the asking price is above or below those sales, in pounds
> • An opening offer to start from, when the evidence supports one
> • The sales behind the figure, and how many there are
> • How long the home has been listed, when we know
>
> When the evidence is thinner, the panel says so: it shows a range instead of one figure, or the facts with no figure at all. It never invents a number.
>
> **Ask Alan about this home**
> Type a question in the panel ("Is the asking price fair?", "What should I offer?") and Alan answers from this home's own report. No sign-in needed.
>
> **Save and compare (free, with a sign-in)**
> Sign in with your Hauscope account to save homes to My Hauscope, and to compare two to four homes side by side: asking price, what the sales say, price per square metre, energy rating and days listed.
>
> **The full report**
> "See the full report" opens the complete picture on hauscope.com, free.
>
> **Free for every buyer**
> The extension and the full report are free. Signing in is optional: without it, you still get every figure and can ask Alan.
>
> **What it reads, and what it sends**
> On a Rightmove listing, the extension reads the details shown on the page (address, postcode, price, property type) and sends them to Hauscope to work out the figures. It works only on Rightmove.
> If you sign in, Hauscope knows your email address, and keeps the homes you save in My Hauscope, where "Forget me" deletes them. If you ask Alan, your question and his answer are kept to run and improve the service.
> We don't sell your data, and we don't collect your browsing history.
> Full privacy policy: hauscope.com/extension-privacy

**Checks before pasting:**
- the Copy Checkpoint: these are draft words;
- "Alan" is never called AI here, as with every Alan surface (`check:alan-words`);
- no em dashes, and no uppercase headings;
- "Compare is free for signed-in people" is Liam's ruling of 4 Dec 2026 (contract §0.6).

## 3. Privacy practices tab

### Single purpose (unchanged in spirit)
> Shows home buyers what nearby sold prices say a Rightmove listing is worth, in Chrome's side panel, with the option to save, compare and ask questions about those homes.

### Permission justifications

| Permission | New in 0.6.0? | Justification to paste |
|---|---|---|
| `sidePanel` | no | Shows the analysis in Chrome's side panel beside the Rightmove listing. |
| `storage` | no | Remembers the person's settings, their sign-in token and recent analyses on their own device. |
| `identity` | **yes** | Used only when the person chooses "Sign in": opens Hauscope's sign-in page in a Chrome sign-in window (`launchWebAuthFlow`) and receives a one-time code back. It doesn't read the person's Google account. |
| Host: `*://*.rightmove.co.uk/*` | no | Reads the listing details shown on the Rightmove page the person is viewing. |
| Host: `https://hauscope.com/*` | no | Sends those details to Hauscope's own server for the analysis, and for save, compare and Alan. |

**Remote code:** No. All code ships in the package.

### Data usage: what to tick

| Category | 0.4.0 (live) | 0.6.0 | Why |
|---|---|---|---|
| Personally identifiable information | — | **tick** | The email address, when the person signs in |
| Authentication information | — | **tick** | The sign-in token kept in the extension's storage |
| Personal communications | — | **tick** (cautious) | Questions typed to Alan, and his answers, are sent to and logged by Hauscope |
| Website content | tick (check it is) | tick | Listing details read from the Rightmove page |
| User activity | — | **tick** (cautious) | The homes a signed-in person saves or compares |
| Web history | — | no | Only the listing being analysed is sent, never a history |
| Location | — | no | The home's location, not the person's |
| Health, Financial and payment | — | no | |

Tick "cautious" items unless Liam rules otherwise. Under-declaring is a common rejection reason; over-declaring isn't.

### The three certifications (all still true)
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** `https://hauscope.com/extension-privacy`. On `origin/main` it already covers sign-in, saved homes, Compare, street pictures, Alan and Forget me (last changed 4 Dec 2026).

## 4. Screenshots
`tests/store/screenshots.mjs` with `STORE_RELEASE=0.6.0` makes them (commit 84d6854 framed the save and compare shots). Not re-run in this session.

## 5. Small things noticed
- The bundled welcome page links to `hauscope.com/privacy`, not `/extension-privacy`. Both exist; worth deciding which one it should point to.
- The live store page (en-GB) showed "No ratings", while the 4 Dec notes said 145 users and 4.7 stars. Worth checking on the dashboard; it may only be how the region's page displays.
