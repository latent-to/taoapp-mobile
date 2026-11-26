/**
 * Every long explanation in the app, in one place.
 *
 * Each explanation is a topic with an id, and a screen shows it as a `(?)` or `(!)` next to
 * whatever it explains. A paragraph between the controls pushes the actual work down the screen
 * and is read once; here the text is one tap away instead of permanently in the way, and there is
 * a single place to keep it truthful.
 *
 * Adding a topic is how you add explanatory copy. A paragraph written straight into a screen is
 * the thing this file exists to prevent.
 */

/** `help` is a question the user might have; `warning` is something they can lose money over. */
export type HelpTone = 'help' | 'warning';

/**
 * A paragraph, or a list of choices read side by side — options, not steps, so they are marked,
 * not numbered.
 */
export type HelpBlock = string | { readonly list: readonly string[] };

export interface HelpTopic {
    tone: HelpTone;
    /** Names the thing being explained, not the action — it is the panel's heading. */
    title: string;
    /** Paragraphs and lists, in reading order. */
    body: readonly HelpBlock[];
}

/** One figure in a live explanation: what it is, and its value. */
export interface HelpRow {
    readonly label: string;
    readonly value: string;
}

/**
 * An explanation built at the moment it is opened, from figures a screen holds — the parts
 * of a fee, say. Same panel, same voice as a topic; the rows come after the paragraphs.
 * Its words still belong here in spirit: the screen supplies figures, not prose.
 */
export interface HelpContent extends HelpTopic {
    readonly rows?: readonly HelpRow[];
}

/**
 * What every "Network fee" says first, wherever it is shown; each page adds only what is its
 * own (on top of the amount, charged whatever the outcome, who pays through a route).
 */
const NETWORK_FEE =
    'What the chain charges to include the transaction in a block. It goes to the network, not to TAOApp.';

/** Who pays a fee signed through a route: the key here, or the account that agreed to pay it. */
const ROUTE_FEE_PAYER =
    'Through a route, the key on this phone that signs pays it — or the account it acts for, when that account agreed to pay its proxy’s fees.';

export const helpTopics = {
    'support-id': {
        tone: 'help',
        title: 'Support ID',
        body: [
            'A randomly generated ID with no name or wallet address encoded. Share it with support to find diagnostic reports from this app installation.',
        ],
    },
    'backup-password': {
        tone: 'warning',
        title: 'The file and its password',
        body: [
            'This file holds your secret keys, protected by this password. Keep the file and the password in separate places.',
            'Anyone with both can spend your funds. Without the password, the file cannot be opened.',
        ],
    },
    'restore-replace': {
        tone: 'warning',
        title: 'Replacing this phone’s accounts',
        body: [
            'Replace deletes every account on this phone, then adds the ones you pick.',
            'A key that is not in the file leaves this phone for good. Make sure you have another copy first.',
        ],
    },
    'backup-not-kept': {
        tone: 'help',
        title: 'What a backup holds',
        body: [
            'It holds the accounts you tick, with their names and what they need on Finney and Testnet.',
            'Developer accounts and custom networks are not included.',
            'Restoring this file in the TAOApp extension replaces the accounts there.',
        ],
    },
    'kept-record': {
        tone: 'help',
        title: 'Kept records',
        body: [
            'A restore keeps the accounts this phone cannot sign for: a Ledger, a QR signer, a multisig or a pure proxy. Your backups include them, so the extension gets them back as they were.',
            'Add as watch-only puts the account in your list to follow its balance and activity. The record stays with it, so your next backup still says what the account is. A multisig or a pure proxy becomes a full account once you can sign for it here.',
            'Removing a record does not affect the account or its funds. To get it back, restore an old backup file.',
        ],
    },
    'remove-unowned-data': {
        tone: 'help',
        title: 'Removing unowned data',
        body: [
            'This data is left over from accounts that are not on this phone. Removing it does not affect any account or funds.',
            'A waiting multisig call may still need it, and only a backup file can bring it back.',
            'Some entries failed a check or may come from a newer extension. They go only if you switch that on.',
        ],
    },
    'transfer-from-extension': {
        tone: 'help',
        title: 'Transfer from TAOApp extension',
        body: [
            'In the TAOApp extension, choose Transfer to TAOApp Mobile:',
            {
                list: [
                    'One account — in that account’s menu under Manage accounts. Then enter the confirmation code it shows.',
                    'All accounts — in Settings → Backup & Restore. Then enter the extension password and choose the accounts.',
                ],
            },
            'Hold the phone over the QR codes until every part is in — the order doesn’t matter.',
        ],
    },
    'ledger-path': {
        tone: 'help',
        title: 'Ledger accounts',
        body: ['A Ledger’s accounts are numbered from 0; an index finds a specific one.'],
    },
    'seed-phrase': {
        tone: 'warning',
        title: 'Your seed phrase',
        body: [
            'These words are the account. Anyone who reads them can spend everything it holds, and nobody — not us, not anyone — can bring the account back once they are gone.',
            'Write them on paper, in this order, and keep the paper where only you can reach it. A screenshot, a photo or a note on your phone is the easiest thing in the world to steal.',
            'You will be asked for a few of the words on the next step, so copy them carefully.',
        ],
    },
    'screenshot-protection': {
        tone: 'warning',
        title: 'Screenshot protection',
        body: [
            'On screens that show a seed phrase, this blanks out screenshots, screen recording and the app-switcher preview — a capture of the screen simply does not contain the words. It covers:',
            {
                list: [
                    'New account: the phrase as it is created, and checking it',
                    'Import existing: the phrase or key you type in',
                    'Show seed phrase and Show secret key',
                ],
            },
            'Your PIN, wherever you type it, and the code from the TAOApp extension when you transfer accounts are always protected, whatever this switch says.',
            'Turn it off only if you consciously want to capture your phrase. A screenshot, a photo or a note on your phone is the easiest thing in the world to steal.',
            'Turning it off first asks your device to confirm it is you. On a device without a passcode, you confirm it in a dialog instead.',
        ],
    },
    'clipboard-auto-clear': {
        tone: 'help',
        title: 'Clipboard auto-clear',
        body: [
            'When you copy a seed phrase, iPhone can erase that copy by itself after the time you pick here — even if TAOApp is closed by then. The copy also stays on this device only, instead of syncing to your other Apple devices.',
            'Off means the copy stays until something replaces it. Whatever you pick, the safest place for the words is still paper.',
        ],
    },
    'ledger-device-remove': {
        tone: 'help',
        title: 'Removing a Ledger device',
        body: [
            'Removes every account connected through this Ledger from this device. The keys stay on your Ledger: add the accounts again at any time by connecting it.',
            'The Bluetooth pairing stays in your phone’s settings; remove the Ledger there to unpair it.',
        ],
    },
    'wallet-reset': {
        tone: 'warning',
        title: 'Deleting wallet data',
        body: [
            'This permanently removes the account list, in-app recovery phrases and secret keys, WalletConnect sessions, settings and cached values stored by TAOApp on this device. Back up every recovery phrase or secret key before continuing.',
            'Accounts, funds and submitted transactions remain on the blockchain. In-app accounts require their recovery phrase or secret key to restore; Ledger and view-only accounts can be connected or added again.',
        ],
    },
    'reveal-seed-phrase': {
        tone: 'warning',
        title: 'Showing your seed phrase',
        body: [
            'These words are the account. Anyone who reads them can spend everything it holds, and nobody — not us, not anyone — can bring the account back once they are gone.',
            'Show them only where no camera, screen share or shoulder can see, and put them only on paper. A screenshot, a photo or a note on your phone is the easiest thing in the world to steal.',
        ],
    },
    'key-type': {
        tone: 'help',
        title: 'Key type',
        body: [
            'The signature scheme the account signs with. Bittensor uses sr25519 everywhere by default, and unless you were told otherwise, that is the one you want.',
            'Pick ed25519 only to match an account that already exists elsewhere with that scheme — the same phrase produces a different address under each, so the choice cannot be changed later.',
        ],
    },
    'apple-watch': {
        tone: 'help',
        title: 'TAOApp on Apple Watch',
        body: [
            'With a paired watch, your portfolio appears on the watch face and in the Smart Stack: the total of every account shown in it, and — a swipe away — each of those accounts with its name, icon and balances. Accounts hidden from the portfolio stay off the watch.',
            'The watch shows whatever was last synced, and it keeps showing it while the phone app is locked — App Lock guards the phone, not the watch. Leave this off if the watch is not private to you.',
        ],
    },
    'app-lock': {
        tone: 'help',
        title: 'App Lock',
        body: [
            'App Lock locks the app behind a PIN of 4 to 8 digits that only TAOApp knows — it is not your phone’s passcode. TAOApp asks for it when it opens and whenever you come back from another app; until then it shows nothing.',
            'Your phone’s biometrics — Face ID, Touch ID or a fingerprint — can answer for the PIN if you turn that on. The PIN always works, and it is the only way to turn App Lock off or change its settings.',
            'It guards this app only. A paired Apple Watch keeps showing what was last synced to it.',
        ],
    },
    'wallet-pin': {
        tone: 'warning',
        title: 'Your wallet PIN',
        body: [
            'The PIN lives only on this phone, and nobody — not us, not anyone — can recover it for you.',
            'If you forget it, the only way back in is deleting all wallet data and restoring your accounts from their seed phrases. Keep those written phrases safe before you rely on the PIN.',
        ],
    },
    'wallet-pin-forgot': {
        tone: 'warning',
        title: 'Forgotten PIN',
        body: [
            'The PIN cannot be recovered. The way back in is “Forgot PIN?” on the lock screen: it deletes all wallet data from this phone, immediately and irreversibly, so you can restore your accounts from their seed phrases.',
            'Without those written phrases the accounts — and their funds — are lost.',
        ],
    },
    'allow-device-passcode': {
        tone: 'warning',
        title: 'Allow device passcode',
        body: [
            'When biometrics fail, the system falls back to your phone’s passcode instead of the wallet PIN.',
            'That makes the wallet only as safe as the phone: anyone who knows your phone’s passcode — or uses it to add their own face or fingerprint — can open the wallet. With this off, a failed biometric check always falls back to the wallet PIN.',
            'Recommended off.',
        ],
    },
    'confirm-transactions': {
        tone: 'warning',
        title: 'Confirm transactions',
        body: [
            'Asks for your biometrics or wallet PIN once more right before a key on this phone signs — a send, a swap, or a connected site’s transaction or sign-in. A Ledger is not asked: its own screen is the confirmation.',
            'With this off, an unlocked app can send funds without another check. This is the setting that closes that gap, at the cost of one extra confirmation per transaction.',
        ],
    },
    'savant-commands': {
        tone: 'help',
        title: 'Savant commands',
        body: [
            'Type one of these into Ask Savant and the app does it at once, without asking Savant. Anything else is a question for Savant. Type / to see this again.',
            {
                list: [
                    'Open a tab, a More item or a Settings page: open wallet, go to swap, take me to subnets, show metrics',
                    'Root: show validators, open halvings',
                    'A subnet, by number or name: open SN 14, show SN 14 validators, show validators of SN 14',
                    'Trade: buy SN 14, sell SN 14',
                    'Swap a pair: swap TAO to SN 14, swap SN 14 for SN 64, swap SN 64 into root',
                    'Currency: set currency to EUR, change currency to euro, switch currency to EUR, switch to EUR',
                    'A validator, by name or hotkey: find validator TAOApp, open validator TAOApp, show validator TAOApp',
                ],
            },
            'A command never carries an amount; you type it on the screen it opens. A question mark makes it a question.',
        ],
    },
    'transaction-results': {
        tone: 'help',
        title: 'Transaction results',
        body: [
            'A swap can take a while to settle. With this on, the phone tells you how it ended even if you have already left the app, and a paired watch shows it while the phone is locked.',
            'iOS asks for permission once. If it was refused, the switch cannot ask again — turn notifications on for TAOApp in the system settings instead.',
        ],
    },
    'portfolio-known': {
        tone: 'help',
        title: 'Known value',
        body: [
            'Some holdings have no current price, or an account could not be read just now. Their worth is not zero, only unknown, so no total is given — only what can be valued.',
            'The total returns as soon as every price is known and every account has answered.',
        ],
    },
    'fiat-currency': {
        tone: 'help',
        title: 'Fiat currency',
        body: [
            'TAOApp shows prices and balances in this currency. Your TAO and subnet tokens stay unchanged.',
            'Exchange Rate API provides daily rates. Charts use the latest rate for past values too. When a rate is missing or outdated, some amounts appear in tokens or as a dash.',
        ],
    },
    'swap-price-not-live': {
        tone: 'warning',
        title: 'Price not live',
        body: [
            "The pool's current price could not be read from the network, so the figures here come from the last price known — the network's own from earlier, or TAO.app's.",
            'Swaps through a pool wait for a live price because it determines their protective limit price. Moving stake between validators on the same subnet does not require a pool price.',
        ],
    },
    'swap-available-stake': {
        tone: 'help',
        title: 'Available to swap',
        body: [
            'This is the part of your stake on this subnet that this swap can take. It can be less than your whole stake there for several reasons.',
            'A validator is chosen: only the stake with that validator is used. Positions below the network minimum stake are left out, because the network would refuse them. And when you move stake to another validator on the same subnet, the stake already with that validator does not count.',
            'Locked stake cannot leave the subnet, and stake a miner key holds as collateral cannot be swapped or moved to another validator. Both stay yours and keep earning.',
        ],
    },
    'locked-stake': {
        tone: 'help',
        title: 'Locked stake',
        body: [
            'A lock keeps alpha on its subnet: you cannot unstake it or swap it off the subnet while the lock holds. The locked alpha stays yours and keeps earning.',
            'One lock per subnet, behind one validator. Locking more adds to it; choosing another validator moves it.',
            'There is no unlock: how a lock frees depends on its mode.',
        ],
    },
    'lock-decay': {
        tone: 'help',
        title: 'How locks decay',
        body: [
            'A decaying lock frees stake continuously: about half of it every three months, then half of what is left, and so on.',
            'As it frees, the stake you can unstake grows on its own.',
        ],
    },
    'lock-perpetual': {
        tone: 'warning',
        title: 'Perpetual locks',
        body: [
            'A perpetual lock does not decay: what it holds stays locked for as long as it stays perpetual.',
            'To free it, switch the lock to decaying; from then on it frees at the decaying pace.',
        ],
    },
    'lock-conviction': {
        tone: 'help',
        title: 'Conviction',
        body: [
            "Conviction is a weight, in the subnet's alpha, that grows the longer stake stays locked and fades as the lock decays. It does not change your earnings.",
            "Its one effect is subnet ownership: when the conviction behind one validator passes 18% of the subnet's staked alpha, on a subnet older than a year, ownership passes to it.",
            'Moving a lock to a validator run by a different coldkey resets its conviction to zero.',
        ],
    },
    'miner-collateral': {
        tone: 'help',
        title: 'Miner collateral',
        body: [
            "On some subnets, part of a miner's registration fee is staked to its key and held as collateral. While held, it cannot be unstaked or moved to another validator.",
            'It is released only by what the miner earns on the subnet. A miner that stops earning, for example after deregistering, keeps it frozen until it earns again. A miner can also set a floor: collateral never drops below it, and earnings top it up until it is reached.',
        ],
    },
    'swap-slippage': {
        tone: 'help',
        title: 'Slippage',
        body: [
            'If the price moves against you by more than this while the swap is on its way, the swap fails instead of filling at the worse price. The network fee is still charged.',
            "Tighter protects your price but fails more often on busy subnets. Looser almost always fills — sometimes at a rate you didn't want.",
        ],
    },
    'swap-price-impact': {
        tone: 'help',
        title: 'Price impact',
        body: [
            'How much your own swap moves the price: the bigger the swap next to the pool, the worse your average rate.',
            'Impact is a heads-up, not a guard. The limit price is what actually stops a bad fill.',
        ],
    },
    'swap-mev-shield': {
        tone: 'help',
        title: 'MEV Shield',
        body: [
            'Pending swaps are public before they land, so others can trade ahead of yours. MEV Shield sends the swap encrypted — there is nothing to read until it is already in a block.',
            'The TAOApp relay submits it for a small flat fee. Direct means you submit it yourself: two network fees, usually cheaper — but an external wallet must approve both signatures within about half a minute, or the swap is simply not sent and can be retried.',
            'Root has no pool to trade against, so the shield does not apply there.',
            'On Testnet or your own node, the relay is set in More → Developers.',
        ],
    },
    'swap-mev-in-settings': {
        tone: 'help',
        title: 'MEV Shield and relay',
        body: [
            'MEV Shield sends the swap encrypted, so nobody can see it coming and trade against you. The relay is the account that carries it to the chain and pays that fee.',
            'Both are set in Settings → MEV Shield and apply to every swap. This swap uses what is set there now.',
        ],
    },
    'mev-relay-account': {
        tone: 'help',
        title: 'Relay account',
        body: [
            'An encrypted swap is carried by an outer transaction, and someone has to sign that and pay its network fee.',
            'The TAOApp relay does it for a small flat fee added to your swap. One of your own accounts can do it instead — it must be created or imported in this app and hold a little TAO. Picking the trading account itself means the swap goes direct.',
        ],
    },
    'swap-network-fee': {
        tone: 'help',
        title: 'Network fee',
        body: [NETWORK_FEE, 'It is charged whether or not the trade fills.'],
    },
    'send-network-fee': {
        tone: 'help',
        title: 'Network fee',
        body: [NETWORK_FEE, 'It comes out of your balance on top of the amount you send.'],
    },
    'send-total': {
        tone: 'help',
        title: 'Total',
        body: [
            'What leaves the account you send from: the amount and the fees it pays now.',
            'A fee another account pays is listed with its payer and not added. A deposit is held, not spent, so it is not added either.',
        ],
    },
    'identity-network-fee': {
        tone: 'help',
        title: 'Network fee',
        body: [NETWORK_FEE, 'It is paid from the account whose identity you set.'],
    },
    'pending-network-fee': {
        tone: 'help',
        title: 'Network fee',
        body: [NETWORK_FEE, 'Each approval, run or cancel pays its own. ' + ROUTE_FEE_PAYER],
    },
    'operation-network-fee': {
        tone: 'help',
        title: 'Network fee',
        body: [NETWORK_FEE, 'Any deposit the operation holds is counted apart. ' + ROUTE_FEE_PAYER],
    },
    'swap-envelope-fee': {
        tone: 'help',
        title: 'Encryption fee',
        body: [
            'An encrypted swap is carried by an outer transaction, and that transaction pays its own network fee. This line is that fee.',
        ],
    },
    'swap-relay-charge': {
        tone: 'help',
        title: 'TAOApp relay fee',
        body: [
            'The TAOApp relay signs and submits the encrypted swap for you. This is its flat fee for doing that.',
        ],
    },
    'swap-fee-payer': {
        tone: 'warning',
        title: 'Which account paid',
        body: [
            'An encrypted swap is two transactions: the swap, and the outer one that carries it. Each pays its own network fee.',
            "With the TAOApp relay or Direct, both fees leave the trading account. With your own relay account, the outer fee leaves that account instead — so it can pay a fee even when the swap didn't run, while the trading account shows no change.",
            'The amount being swapped is untouched unless the swap actually ran.',
        ],
    },
    'swap-allow-partial': {
        // A question, not a hazard: the limit still guards the price of whatever fills —
        // the surprise is a split result, never money lost.
        tone: 'help',
        title: 'Allow partial fill',
        body: [
            "Off, a swap that can't fully fill at your limit fails whole. On, the chain fills what it can at an acceptable price and leaves the rest.",
            "You can end up holding some of both sides, in amounts you didn't choose. Leave it off unless a partial result is genuinely useful.",
        ],
    },
    'swap-recommended-validator': {
        tone: 'help',
        title: 'Recommended validator',
        body: [
            'Stake always sits with a validator. On, it goes to the TAOApp validator — nothing to choose.',
            'Off, you pick one yourself. The validator affects rewards; it never affects the swap itself or who controls the funds.',
        ],
    },
    'swap-all-positions': {
        tone: 'help',
        title: 'Use all positions',
        body: [
            'The same subnet can be held through several validators as separate positions. Off, a sale draws from the one you select.',
            'On, it draws from all of them in one atomic transaction, smallest first — small positions close completely and the remainder consolidates into the largest.',
        ],
    },
    'validator-apy': {
        tone: 'help',
        title: 'Root APY',
        body: [
            'The yearly rate a validator is paying on the TAO staked to it on Root, after its own take. It is worked out from what it actually pays out, not from what it promises.',
            'A dash means the latest measurement did not cover this validator \u2014 usually because it holds too little stake on Root to measure. A rate from an earlier run is not shown in its place, because it would be read as current.',
        ],
    },
    'swap-full-exit': {
        tone: 'help',
        title: 'Selling a whole position',
        body: [
            "The chain won't hold a position below its minimum stake, so a sale that would leave less than that can't run as typed.",
            'Instead the position closes completely: slightly more is sold than you typed — always less than the minimum stake — and the exact figure is shown before you confirm.',
        ],
    },
    'my-validators': {
        tone: 'help',
        title: 'My validators',
        body: [
            'Hotkeys are the on-chain identities your account (the coldkey) owns. A hotkey runs a validator or miner; this page lists yours and where each one is registered.',
            'For every subnet registration you see the slot (UID), validator trust, the alpha earned per epoch, how long ago the hotkey last set weights, and whether it holds a validator permit.',
            'Staking to a validator does not make its hotkey yours — those positions live in Wallet. This page is for accounts that operate validators or miners.',
            'The list is read straight from the chain, so a hotkey appears here once it is associated with your account — after its first registration, for example.',
        ],
    },
    'coldkey-identity': {
        tone: 'help',
        title: 'Coldkey identity',
        body: [
            'You can set a name, links and description for your active account when it owns at least one hotkey currently registered on a subnet or Root.',
            'Staking to someone else’s hotkey does not qualify. Owning a subnet is not required.',
            'The update is signed by this account and applies to its coldkey identity. Only an account with its own key in this app can sign it. Hotkey registration is checked again before signing.',
        ],
    },
    'subnet-admin': {
        tone: 'help',
        title: 'Subnet identity',
        body: [
            'Edit the on-chain name, links and description of a subnet owned by your active account.',
            'Only the coldkey that owns a subnet can change its identity; the chain itself enforces this when the update is signed.',
            'The About-page content shown on tao.app travels in a separate payload and is edited on the web; saving here leaves it untouched.',
        ],
    },
    'developer-mode': {
        tone: 'help',
        title: 'Developer mode',
        body: [
            'Lets the app use Testnet or your own node, for building and testing.',
            'Testnet TAO is worth nothing. Your own node can be a copy of Finney, and then every transaction spends real TAO.',
            'A frame around the screen shows you are off Finney. Turning the mode off brings you back.',
        ],
    },
    'developer-network': {
        tone: 'help',
        title: 'Network',
        body: [
            'Finney is the real Bittensor network. Testnet is for testing; its TAO is worth nothing.',
            'Custom connects to a node you run, until the app restarts.',
        ],
    },
    'developer-custom-rpc': {
        tone: 'help',
        title: 'Custom RPC',
        body: [
            'Connects the app to a node you run, until the app restarts.',
            'A node proven to be on Finney’s or Testnet’s chain works as that network. On any other node, prices, history, Savant and alerts are off.',
            'On a phone, use your computer’s network address, not 127.0.0.1.',
        ],
    },
    'dev-accounts': {
        tone: 'warning',
        title: 'Dev accounts',
        body: [
            'Alice, Bob, Charlie, Dave and Eve: the accounts a Substrate development chain starts with, for testing on Testnet or your own node.',
            'Their keys are public. Anyone can spend what is sent to them, so never send them anything of value.',
            'They are shown only in Developer mode and never on Finney — nor on your own node when it is a copy of Finney. While shown, a site or MEV Shield can use them like any other account; a backup does not include them.',
        ],
    },
    'developer-relay': {
        tone: 'help',
        title: 'Dev MEV Shield Relay',
        body: [
            'Where MEV Shield sends swaps on Testnet or your own node. Finney always uses the TAOApp relay.',
            'Leave it empty to send shielded swaps yourself.',
        ],
    },
    'root-claim': {
        tone: 'help',
        title: 'Claiming root dividends',
        body: [
            "Root dividends are not paid out as they accrue. Each root validator puts its stakers' share into a basket — a fund of subnet tokens — and your part of it waits there until you claim it. Nothing claims it for you.",
            'A claim sells your part of the basket back to TAO and adds it to your root stake with the same validator. Nothing from the basket lands on your free balance — only the network fee is paid from it.',
            "The amounts are the chain's own preview of the claim right now. They move a little with every block, so the claim checks them again just before you sign.",
            'Below a minimum the chain does nothing with a claim but still charges its fee, so a claim that small cannot be sent.',
            'A part you bought into a basket yourself is claimed the same way, and lands on root the same way.',
        ],
    },
    basket: {
        tone: 'help',
        title: "A validator's basket",
        body: [
            "Each root validator holds a basket: a fund of subnet tokens that its stakers' root dividends buy into, and that the validator rebalances. Buying in puts your TAO into what the basket holds now, in the same proportions, and gives you a part of it.",
            'Your part is worth what selling it would fetch, so it moves with the tokens inside. It shows in your wallet as Root baskets, at what a claim would pay.',
            'The only way out is a claim. It sells your part and adds the TAO to your root stake with this validator — never to your available balance. Moving it from there is a separate unstake.',
        ],
    },
    'basket-risk': {
        tone: 'warning',
        title: 'You can get back less',
        body: [
            'Buying in buys every token in the basket, each in its own pool, and every purchase moves its pool. Your part starts out worth less than you put in — more so for a large amount or a basket of small pools. The chain sets no price limit on these purchases; MEV Shield keeps others from trading against them.',
            'After that your part rises and falls with the tokens inside. Nothing protects the amount.',
            'You get is the most your part can start out worth. Once the buy lands, Root baskets in your wallet shows what it is worth.',
        ],
    },
    'basket-cover': {
        tone: 'warning',
        title: 'What a buy returns',
        body: [
            "A buy gets a part of the basket no larger than what it adds to each token the basket holds. For a token whose pool is shallow, the basket's holding is worth far more at the pool price than its sale would bring — and that one token caps every buy.",
            'So a basket returns the same share of any amount: what you get is what you put in, times that share. Your own purchases move the pools and can only lower it.',
            "Below half, a buy is not offered — most of it would stay with the basket's other holders.",
        ],
    },
    'basket-fee': {
        tone: 'help',
        title: 'Basket buy fee',
        body: [
            'The figure is the most this buy can cost. The chain charges it up front and returns what the buy did not use.',
            'If the buy fails on chain, the fee is still charged. That is why a buy that cannot go through is not offered: below the minimum for this basket, over what you can spend, or into a basket that could not be claimed back out of.',
        ],
    },
    'basket-dividends-settling': {
        tone: 'help',
        title: 'Basket dividends settling',
        body: [
            'This basket has earned dividends the chain has not added to it yet. It adds them at the start of the next buy, and they can bring in a token the basket does not hold now.',
            'How much of your buy that token would need cannot be known in advance, and a buy that falls short fails with its fee charged. So buying in waits until the chain has settled them, usually within a few minutes.',
        ],
    },
    'root-claim-dust': {
        tone: 'warning',
        title: 'Dust is forfeited',
        body: [
            'A basket holds small slices of many subnets. When your share of a slice is too small to sell, the claim skips it and that value stays in the basket for its other holders — it is not paid to you later.',
            'The share skipped shrinks as your dividends grow: waiting before you claim usually forfeits less.',
        ],
    },
    'root-claim-fee': {
        tone: 'warning',
        title: 'Fee may exceed the claim',
        body: [
            'The fee shown is the most this claim can cost; the chain refunds what the claim does not use, so the real fee is usually lower.',
            'Even so, while the amount is this small the claim may cost more than it pays. Letting dividends build up first avoids that.',
        ],
    },
    'root-claim-network-fee': {
        tone: 'help',
        title: 'The claim fee',
        body: [
            'The fee of the claim you selected, priced on the very transaction you sign. The figure is the most it can cost: the chain refunds the work a claim does not use, so the real fee is usually lower.',
            'The fee is paid from your free balance. What the claim redeems goes to your root stake.',
        ],
    },
    'root-claim-too-heavy': {
        tone: 'help',
        title: 'Claimed only with all',
        body: [
            "A claim of one validator has a fixed amount of work it may do. This validator's basket holds more subnets than that, however small your share, so the chain would refuse a claim of it alone — and still charge the fee.",
            'Your share stays in the basket and keeps its value. Claiming all your validators at once has a larger allowance and takes it along, while they fit in one claim; otherwise it can be claimed once the basket is smaller.',
        ],
    },
    'backendless-metrics': {
        tone: 'help',
        title: 'Metrics on this network',
        body: [
            'Prices, charts, Fear & Greed and discussions come from TAO.app, which serves Finney only, so they are not shown on this network.',
            'What the chain answers on its own is here: Root validators with their stake, and the halvings.',
        ],
    },
    'validator-backend-figures': {
        tone: 'help',
        title: 'Not on this network',
        body: [
            'Root APY and dividends are worked out by TAO.app from a day of chain history. This network has no TAO.app service, so they are not shown here.',
            'The validator, its stake, take and name are read from the chain itself and are shown as usual.',
        ],
    },
    'root-claim-selection': {
        tone: 'help',
        title: 'One validator or all',
        body: [
            'The chain claims either one validator or every validator at once — two or more single claims do not fit in one transaction. So you select one, or all of them.',
            'Claiming all is one transaction with one fee. A validator whose basket is too large to claim on its own is claimed only together with all.',
            'When the baskets together hold more than one transaction can walk, the chain would refuse claiming all and still charge the fee — so all is not offered, and you claim one validator at a time; a basket too large on its own waits until it is smaller.',
        ],
    },
    'root-claim-all': {
        tone: 'help',
        title: 'Too many for one claim',
        body: [
            'Claiming every validator at once is one transaction with a fixed amount of work. With several validators whose baskets hold many subnets, it would pass that limit — and the chain would refuse it while still charging the fee.',
            'Claim each validator on its own instead: select one, claim it, then the next. You choose which ones are worth claiming now. A basket too large to claim on its own waits until it is smaller — your share in it keeps its value.',
        ],
    },
    'subnet-incentives': {
        tone: 'help',
        title: 'Incentive mechanism',
        body: [
            'Every subnet sets its own scoring rules: what miners must produce, and how validators judge it. Validators score the miners, and the subnet’s emissions are paid out by those scores.',
            'Good rules reward real work and are hard to game — that is what keeps a subnet’s output, and its token, worth something.',
        ],
    },
    'subnet-profile-owner': {
        tone: 'help',
        title: 'Who wrote this profile',
        body: [
            'The subnet’s owner published this profile on chain, with the subnet’s identity, and it is shown as they wrote it. TAO.app does not verify their claims.',
            'It is information, not advice: do your own research before you buy or stake.',
        ],
    },
    'subnet-profile-curated': {
        tone: 'help',
        title: 'Who wrote this profile',
        body: [
            'TAO.app keeps this profile from what the subnet has made public. Its owner has not published one on chain yet; when they do, theirs is shown instead.',
            'It is information, not advice: do your own research before you buy or stake.',
        ],
    },
    'macro-sum-alpha-prices': {
        tone: 'help',
        title: 'Sum of alpha prices',
        body: [
            'Every subnet has its own token, alpha, priced in TAO. This adds those prices up across all subnets.',
            'The network’s emission design pulls the sum toward 1 τ over time, so how far it sits from 1 shows how far subnet prices are from that balance.',
        ],
    },
    'macro-tao-in-subnets': {
        tone: 'help',
        title: 'TAO in subnets',
        body: [
            'The share of TAO held in the subnets’ trading pools. Root, subnet 0, is left out — it has its own row.',
        ],
    },
    'macro-reserves-injected': {
        tone: 'help',
        title: 'Reserves against injected',
        body: [
            'Compares the TAO in the subnets’ pools (their reserves) with the TAO the network has injected into them. Reserves are the injected TAO plus what stakers put in, Root left out.',
            'Below zero, more TAO has been taken out of the pools than staked into them.',
        ],
    },
    'tao-market-stats': {
        tone: 'help',
        title: 'TAO market figures',
        body: [
            'Market cap is the price of one TAO times the TAO in circulation. Fully diluted is the same price times all 21 million TAO there will ever be.',
            'Volume 24h is the TAO traded over the last day, valued in your currency, with how it changed from the day before.',
            'Circulating is the TAO in circulation now, out of the 21 million cap.',
        ],
    },
    halvings: {
        tone: 'help',
        title: 'TAO halvings',
        body: [
            'TAO has a fixed cap of 21 million. Each block mints a reward, and that reward halves every time total issuance crosses the next halfway mark to the cap: 10.5M, then 15.75M, then 18.375M, and so on.',
            'The figures here are read from the chain: total issuance and the reward a block mints right now.',
            'The date is an estimate — blocks to go at one block every 12 seconds. TAO burned or recycled leaves issuance again, so the real halving tends to land a little later than this date.',
        ],
    },
    'swap-move-stake-risk': {
        tone: 'warning',
        title: 'Changing validator across subnets',
        body: [
            'On this network, moving stake to a different validator across subnets uses a call that accepts no limit price. It trades through the pools with no guard, and the slippage setting does not apply.',
            'To keep the guard, swap on the same validator, or sell to TAO and buy back as two protected swaps. A validator change within one subnet crosses no pool and needs no guard.',
        ],
    },
    'social-ai-summary': {
        tone: 'help',
        title: 'AI summaries',
        body: [
            "Written by AI once a day from each subnet's channel in the Bittensor Discord. It can be wrong or miss things. Days are in UTC.",
            'Anyone can post there, including impersonators, and the summary can repeat a scam as news. Never send funds or connect a wallet because of it.',
            'On a subnet\'s page, tap a point to open the Discord message it comes from; "+2" means two more back it, and you pick one from a list. You need to be a member of the Bittensor Discord to see them.',
            'Not investment advice.',
        ],
    },
    'social-x-posts': {
        tone: 'help',
        title: 'Posts on X',
        body: [
            'The newest posts of the X account listed for this subnet, shown as written. Replies are left out.',
            'TAO.app does not check that the account belongs to the team, and accounts can be fake. Never send funds or connect a wallet because of a post.',
        ],
    },
    'dapp-connected-sites': {
        tone: 'help',
        title: 'Connected sites',
        body: [
            'A connected site can see the addresses and names of the accounts you chose and ask TAOApp to sign. It cannot sign anything itself: every request opens in TAOApp, shows what it does, and needs your confirmation and your biometrics, PIN or passcode.',
        ],
    },
    'dapp-unverified-site': {
        tone: 'warning',
        title: 'Check the site',
        body: [
            'A site names itself; anyone can copy a name, an icon and even an address. WalletConnect confirms where a request really comes from when it can. When it finds the site somewhere other than it claims, TAOApp shows where it really is; when it cannot check at all, the address shown is only what the site claims. Before you connect or sign, make sure it is the site you opened.',
            'A sign-in from a site whose address is not confirmed is not signed: nothing ties it to the address it names, so it could be another site’s sign-in passed off as its own.',
            'Sites that are not tao.app are made by others. TAOApp shows what they ask for, but cannot tell you whether to trust them.',
        ],
    },
    'dapp-danger-coldkey-swap': {
        tone: 'warning',
        title: 'Swapping the coldkey',
        body: [
            'This moves everything the account holds — TAO, stake, subnets — to another key, for good. Whoever holds that key owns it all.',
            'Sign it only if you are moving the account to a key of your own and you started this yourself. A site asking for it unprompted is stealing the account.',
        ],
    },
    'dapp-danger-control': {
        tone: 'warning',
        title: 'Giving control of the account',
        body: [
            'This lets another account act for this one: depending on the kind, it can stake, unstake or move everything, without asking you again.',
            'Sign it only for an account you control or a service you trust with your funds. You can remove a proxy later, but what it did by then stays done.',
        ],
    },
    'dapp-danger-send-all': {
        tone: 'warning',
        title: 'Sending all TAO',
        body: [
            'This sends all of the account’s free TAO in one transfer. Check the destination address in full before you sign.',
        ],
    },
    'dapp-danger-kill-pure': {
        tone: 'warning',
        title: 'Destroying a pure proxy',
        body: [
            'This destroys a pure proxy account for good. Nobody can sign for it again, so anything it still holds — TAO, stake — is lost forever.',
            'Sign it only for a pure proxy you made yourself and have already emptied.',
        ],
    },
    'dapp-danger-blind-approval': {
        tone: 'warning',
        title: 'Approving an unseen call',
        body: [
            'This approves another call by its hash alone. The call itself is not in the request, so TAOApp cannot show you what it does — once it goes through, it can do anything this account can, including moving everything it holds.',
            'Sign it only if you made the call yourself, or checked its hash against the full call somewhere you trust.',
        ],
    },
    'dapp-danger-contract-call': {
        tone: 'warning',
        title: 'Running a smart contract',
        body: [
            'This runs code in a contract on Subtensor’s EVM. TAOApp can show which contract is called, but not what the contract will do — it can move whatever the call gives it access to.',
            'Sign it only for a contract and a site you trust.',
        ],
    },
    'dapp-danger-remove-proxy': {
        tone: 'warning',
        title: 'Removing a proxy',
        body: [
            'This removes one proxy of an account the call names. Whoever acted for it through that proxy loses the right.',
            'On a pure proxy, a full-control proxy may be the only way to control it: removing the last one leaves nobody who can ever sign for it, and what it holds is lost.',
            'TAOApp removes proxies from the account’s page, where what remains is checked first. Sign it from a site only if you meant exactly this.',
        ],
    },
    'dapp-danger-remove-proxies': {
        tone: 'warning',
        title: 'Removing every proxy',
        body: [
            'This removes every proxy of this account at once. Any account or app that acts for it through a proxy loses that right.',
            'On a pure proxy, its proxies are the only way to control it: removing them all leaves nobody who can ever sign for it, and what it holds is lost.',
            'Sign it only if you meant to end every proxy of this account.',
        ],
    },
    'dapp-danger-fee-consent': {
        tone: 'warning',
        title: 'Who pays a proxy’s fees',
        body: [
            'This changes whether this account pays the network fees of a proxy acting for it. While it does, every call that proxy makes for this account is paid from this account’s balance.',
            'Sign it only for a proxy you trust with this account’s TAO.',
        ],
    },
    'dapp-danger-cancel-operation': {
        tone: 'warning',
        title: 'Cancelling a multisig operation',
        body: [
            'This cancels a call waiting for the multisig’s approvals. The approvals given so far are lost, and the call does not run unless it is opened again.',
            'Sign it only if the other signatories agreed to drop it.',
        ],
    },
    'site-network-fee': {
        tone: 'help',
        title: 'Network fee',
        body: [NETWORK_FEE, ROUTE_FEE_PAYER],
    },
    'dapp-route-in-app': {
        tone: 'help',
        title: 'Signing through another account',
        body: [
            'An account whose key is not on this phone signs for a site through a proxy or a multisig: the key here signs a transaction that carries the site’s.',
            'Through a multisig or a proxy with a delay, the site’s transaction cannot be signed and returned while the site waits. TAOApp can start it instead: it opens the operation or announces the call, and tells the site it was started here. Follow it, approve it or run it in Pending. A trade started this way must keep its price limit and fill whole, as it may run later.',
            'Such an account cannot sign a message or a sign-in, and MEV Shield cannot protect what it sends.',
        ],
    },
    'dapp-shield-wrapper': {
        tone: 'help',
        title: 'Encrypted transaction',
        body: [
            'This submits an encrypted transaction — normally the one you signed a moment ago — so nobody can trade against it before it lands. What is inside cannot be read here; signing this pays the fee to submit it.',
            'An account that signs through another one cannot be protected this way: the site is told to send without MEV Shield.',
        ],
    },
    'find-accounts-to-act-for': {
        tone: 'help',
        title: 'Find accounts to act for',
        body: [
            'The search reads every proxy list on this network once, when you tap Search, and lists the accounts your keys and multisigs can act for — directly, or through up to four steps. Accounts this phone already signs for are not listed again: when a proxy reaches one of them, its route is offered as you sign.',
            'Nothing is added from the list. A picked account opens Import Proxy, which checks its route on chain again before keeping it.',
        ],
    },
    'act-as-account': {
        tone: 'help',
        title: 'Import Proxy',
        body: [
            'The real account is the one acted for; the delegate is one of your accounts that can sign — the proxy it made, or one that reaches it through up to four steps of proxies and multisigs.',
            'Search on chain reads the real account’s proxies and shows each route from that delegate to it, with its proxy types and waits. Nothing is added when there is none. TAOApp reads the route again before every signature, so any of your accounts that reaches the real one can sign for it — chosen in Choose signer.',
            'A multisig or a pure proxy already kept on this phone is not added here: it comes back as what it is.',
        ],
    },
    route: {
        tone: 'help',
        title: 'Signing path',
        body: [
            'How your signature reaches the account it acts for: each proxy or multisig it passes through, down to the key on this phone that signs.',
            {
                list: [
                    'Proxy — the account allowed your key to act for it, within its proxy type.',
                    'Announced — the call waits out a delay before it can run, and can be rejected meanwhile.',
                    'Multisig — the call waits for enough signatories to approve it.',
                ],
            },
        ],
    },
    'route-choices': {
        tone: 'help',
        title: 'Sign with',
        body: [
            'Each route is a key on this phone and the proxies or multisigs it goes through. TAOApp starts with the fewest steps and the least access.',
            'A route that cannot be used says why. A route you pick here is for this signature only, unless you make it the default.',
        ],
    },
    'route-remember': {
        tone: 'help',
        title: 'Default signer',
        body: [
            'The route you pick signs for this account on this network from now on. If the route later changes or disappears, TAOApp removes it and asks again.',
        ],
    },
    'default-signer-blocked': {
        tone: 'help',
        title: 'Doesn’t sign now',
        body: [
            'Its route is still on the chain, but it cannot sign at the moment. An account on it is busy or short of its fee, or its proxy type does not allow the call.',
            'It stays your default and signs again once that clears.',
        ],
    },
    'default-signer-gone': {
        tone: 'help',
        title: 'Its route is gone',
        body: [
            'The chain no longer has the relation it went through. The next signature removes it and asks for a route again.',
        ],
    },
    'default-signer-no-key': {
        tone: 'help',
        title: 'Its key isn’t here',
        body: [
            'The default signs with the account’s own key, and that key was removed from this phone.',
        ],
    },
    'site-route-limits': {
        tone: 'help',
        title: 'Routes a site allows',
        body: [
            'The routes offered here are cut to what this site’s request can take. An instant route hands the site a signed transaction back, so the site must say it accepts one; a route that waits runs the call later, so the call must keep a price limit and fill whole.',
            'The account’s other routes are not gone — they are just not usable for this request. In Send and Swap they all stand.',
        ],
    },
    'route-dead-end': {
        tone: 'help',
        title: 'No key behind it',
        body: [
            'Every account behind this step was read, and none of them is a key on this phone. Signing this way needs one of them added here — or a proxy of one of them that is.',
        ],
    },
    'route-not-checked': {
        tone: 'help',
        title: 'Not fully checked',
        body: [
            'There were more accounts behind this step than one reading could walk, so a way to sign through it may exist unseen. Reading again walks it further.',
        ],
    },
    'route-depth-cap': {
        tone: 'help',
        title: 'Too many steps',
        body: [
            'TAOApp signs through at most 4 steps between the account and a key. Ways deeper than that are not looked for.',
        ],
    },
    'site-route-nonce': {
        tone: 'help',
        title: 'Routes and the site’s nonce',
        body: [
            'Signed with this account’s own key, the transaction uses exactly what the site built — its nonce, era and tip — so the site’s own series of transactions stays unbroken.',
            'Signed through a route, TAOApp builds the transaction itself, with the signing key’s own nonce and a fresh era; a route that waits is started here and followed in Pending. A site sending several transactions in a row may expect its own series: choose a route only when that is what you want.',
        ],
    },
    'route-second-operation': {
        tone: 'help',
        title: 'A second operation',
        body: [
            'One signatory of this multisig is also a multisig, so it votes separately. Its members approve that vote in Pending as a second operation.',
            'Its deposit comes back when it runs or is cancelled.',
        ],
    },
    'route-waits': {
        tone: 'help',
        title: 'A route that waits',
        body: [
            'Through a multisig, this runs once enough signatories approve it. Through a proxy with a delay, it can run once the delay has passed, and the account can reject it until then.',
            'Nothing moves before that. Follow it in Pending.',
        ],
    },
    'swap-route-mev': {
        tone: 'help',
        title: 'MEV Shield on a route',
        body: [
            'Through a proxy, the key that signs shields the swap: its own encrypted transaction carries the proxy call. The shield never goes inside the proxy, and the TAOApp relay does not carry it.',
            'A swap that waits for approvals or a delay is sent plain — it runs later, sent by someone else — and so is one signed by a Ledger. Its price limit, where it has one, still guards it.',
        ],
    },
    'proxy-types': {
        tone: 'help',
        title: 'Proxy type',
        body: [
            'A proxy type limits what the proxy can do for this account. The chain decides it: TAOApp reads each type’s allowed calls from the network in use.',
            'Pick the narrowest type that covers what the proxy needs. Any lets it do everything this account can.',
            'A type the network has retired allows nothing any more. A proxy of that type is shown as retired and can only be removed.',
        ],
    },
    'proxy-delay': {
        tone: 'help',
        title: 'Delay',
        body: [
            'With a delay, the proxy must announce each call and wait that many blocks before it runs. Meanwhile you can reject it from this account.',
            'A delay of a day or more gives you time to notice and stop a call you did not expect.',
        ],
    },
    'proxy-deposit': {
        tone: 'help',
        title: 'Proxy deposit',
        body: [
            'Each proxy reserves a deposit on this account. It stays yours and is returned when the proxy is removed.',
        ],
    },
    'proxy-give-up': {
        tone: 'warning',
        title: 'Ending a proxy',
        body: [
            'Ends every proxy the keys on this phone hold for this account, in one signature. They can no longer act for it, and its proxy deposits are returned to it.',
            'Proxies held by a multisig, a pure proxy or another account stay. Remove those one at a time under Proxy delegates on its page.',
        ],
    },
    'announcement-deposit': {
        tone: 'help',
        title: 'Announcement deposit',
        body: [
            'Announcing a call holds a deposit on the proxy that announced it, returned when the call runs, is withdrawn or is rejected.',
        ],
    },
    'run-funds-short': {
        tone: 'warning',
        title: 'Funding needed later',
        body: [
            'This approval does not move the transfer or trade funds. The named account needs the estimated top-up before execution, which checks its funds again. Fees, deposits and balances can change before then.',
        ],
    },
    'announcement-deposit-short': {
        tone: 'warning',
        title: 'Not enough for the deposit',
        body: [
            'The account that announces pays this deposit when the multisig’s last signatory approves. If it does not hold that much then, the operation runs and fails: it is removed and its approvals are spent.',
        ],
    },
    'fee-later': {
        tone: 'help',
        title: 'Fee when it runs',
        body: [
            'Once the wait is over, running the call is a second transaction, started from Pending. Whoever runs it pays this fee then — from this phone, the account you run it as.',
            'The figure is today’s estimate; the fee is weighed again when it runs.',
        ],
    },
    'fee-now-opening': {
        tone: 'help',
        title: 'Fee for opening',
        body: [
            'Opening the operation is paid now, by the signer who opens it.',
            'The call itself runs with the last approval, and the signer who gives it pays that fee then.',
        ],
    },
    'multisig-deposit': {
        tone: 'help',
        title: 'Multisig deposit',
        body: [
            'Opening a multisig operation holds a deposit on the signer who opens it, returned when it runs or is cancelled.',
        ],
    },
    'pure-deposit': {
        tone: 'help',
        title: 'Pure proxy deposit',
        body: [
            'Creating a pure proxy reserves a deposit on the account that creates it. It is returned to that account only when the pure proxy is removed — after an ownership transfer too.',
        ],
    },
    'real-pays-fees': {
        tone: 'help',
        title: 'Who pays network fees',
        body: [
            'Usually a proxy pays the fee for each transaction it signs for this account. Turn it on and this account pays instead.',
            'If this account runs out of TAO, those transactions fail. It does not work for proxies with a delay or for multisigs.',
            'Only this account can change it: its own key, or its proxy on this phone. Through a proxy, turning it on needs an Any one.',
        ],
    },
    'proxy-remove-consent': {
        tone: 'help',
        title: 'Fee setting is cleared',
        body: [
            'Removing this proxy also turns off “Real account pays fees” for it, even if another proxy relation with the same account remains. Turn it on again if you still want it.',
        ],
    },
    'grant-announce-bypass': {
        tone: 'warning',
        title: 'Announcements bypass limits',
        body: [
            'This type lets the proxy make this account announce calls for any account it is a delayed proxy of. Those calls later run with that account’s own proxy type, not this one’s narrower limits.',
        ],
    },
    'grant-consent-griefing': {
        tone: 'warning',
        title: 'Fee setting can be cleared',
        body: [
            'This type can turn off “Real account pays fees” for any of this account’s proxies, which can stop them from working.',
        ],
    },
    'grant-derivative-accounts': {
        tone: 'warning',
        title: 'Derivative accounts too',
        body: [
            'This type can act as this account’s derivative accounts as well, and move whatever they hold.',
        ],
    },
    'grant-proxies': {
        tone: 'warning',
        title: 'It can add proxies',
        body: [
            'This type can give this account more proxies, of types it holds itself. They stay after this proxy is removed: check the list again when you remove it.',
        ],
    },
    'grant-preimage-holds': {
        tone: 'warning',
        title: 'It can lock TAO',
        body: [
            'This type can store call data on chain for this account, which reserves its TAO as a deposit until that data is removed.',
        ],
    },
    'grant-threshold-bypass': {
        tone: 'warning',
        title: 'Approvals are bypassed',
        body: [
            'This account is a multisig. A proxy acts on its own, without the approvals the multisig otherwise needs.',
        ],
    },
    'multisig-threshold': {
        tone: 'help',
        title: 'Approvals needed',
        body: [
            'How many signatories must approve before a call runs. Changing this number or the signatories creates a different multisig with a new address.',
        ],
    },
    activity: {
        tone: 'help',
        title: 'Activity',
        body: [
            'Transactions sent from this phone, for every account on it, on the network you are on — the most recent ones, those that failed included. Each shows how it ended once the chain answers.',
            'Not listed: transfers you received, transactions sent from another device or the extension, and messages a site asked you to sign. On Finney, every transfer in and out of an account is in Wallet → Transfers.',
            'Not finding a transaction here does not mean it did not happen: check your balance before sending it again. On your own node that is not a copy of Finney or Testnet, this list lasts only until you leave it.',
        ],
    },
    pending: {
        tone: 'help',
        title: 'Pending',
        body: [
            'Things your accounts need to act on: multisig approvals, and calls a proxy has announced. A call is a transaction waiting to run.',
            'TAOApp checks only while Pending or the account list is open.',
        ],
    },
    'pending-unexpected': {
        tone: 'warning',
        title: 'No record on this phone',
        body: [
            'This account announced a call this phone has no record of. Once the wait ends, anyone can run it.',
            'If you didn’t make it, withdraw it now and check who has this account’s keys.',
        ],
    },
    'pending-call-missing': {
        tone: 'warning',
        title: 'Call not on this phone',
        body: [
            'This phone has only the call’s hash, a short code that identifies it. To see what the call does, paste it from whoever opened it.',
            'You can still approve, reject or withdraw without it.',
        ],
    },
    'pending-unreadable-call': {
        tone: 'warning',
        title: 'Call can’t be read here',
        body: [
            'This phone has the call but cannot read it. The network may have updated since it was made.',
            'You can still approve, reject or withdraw it by its hash.',
        ],
    },
    'pending-execution-funding': {
        tone: 'help',
        title: 'TAO needed to execute',
        body: [
            'Execute checks the accounts that pay the call, on both the latest and finalized blocks. A top-up may need to finalize before you refresh and review again.',
            'The check keeps enough TAO for the whole call without relying on incoming transfers, stake proceeds or later deposit refunds. This conservative bound can refuse a call that would use those credits. It does not check whether enough stake is held.',
            'A multisig that only announces keeps its existing deposit warning: that announcement can still fail if its delegate lacks the deposit.',
            'Balances can still change after the check. If the call fails on chain, the multisig operation can be removed even though the intended action did not complete.',
        ],
    },
    'pending-approve': {
        tone: 'warning',
        title: 'Approving',
        body: [
            'Once enough signatories approve, this call can spend the multisig’s funds. Approve only if you have checked its hash against the full call somewhere you trust.',
        ],
    },
    'pending-veto': {
        tone: 'warning',
        title: 'Announced against this account',
        body: [
            'A proxy has announced a call for this account. It can run when the wait ends. Reject it before then if you do not want it.',
            'TAOApp does not check in the background, so open Pending often.',
        ],
    },
    'pending-announce-call': {
        tone: 'help',
        title: 'A multisig announcing a call',
        body: [
            'Once enough signatories approve, the call is announced and a wait begins. How long is decided when it runs, by the proxy it runs through.',
            'When the wait ends, it can run. Until then, the account can reject it.',
        ],
    },
    'pending-withdraw-multisig': {
        tone: 'warning',
        title: 'Withdrawing takes the multisig’s approvals',
        body: [
            'Withdrawing as a multisig opens an operation of its own: enough of its signatories must approve it first.',
            'Until they do, anyone can still execute the announcement once its wait is over.',
        ],
    },
    'multisig-signatory-through-proxy': {
        tone: 'help',
        title: 'Signed here through a proxy',
        body: [
            'None of the signatories has its key on this phone, but one of them has an Any proxy, with no delay, that this phone signs with.',
            'That signatory’s approvals are signed through the proxy, as Send and Pending sign. If the proxy is removed, this phone can no longer approve for it.',
        ],
    },
    'multisig-no-signer-here': {
        tone: 'help',
        title: 'Who signs a multisig here',
        body: [
            'A multisig is kept on this phone when one of its signatories is an account here that signs, or one this phone signs for through an Any proxy with no delay.',
            'A watched address alone, a proxy with a delay or a narrower proxy type cannot approve for it here.',
        ],
    },
    'pending-signatory-delayed': {
        tone: 'help',
        title: 'Signing through a delayed proxy',
        body: [
            'This phone reaches this signatory only through a proxy with a delay. A signature through it would wait, and the operation can change in the meantime, so the app does not sign that way.',
            'The other signatories can still sign. A proxy without a delay lets this one sign here too.',
        ],
    },
    'multisig-share': {
        tone: 'help',
        title: 'Multisig share',
        body: [
            'A share holds this multisig’s signatories, approvals needed and waiting calls, protected by a passphrase.',
            'To add it, one of its signatories must be an account on this phone.',
        ],
    },
    'multisig-scan': {
        tone: 'help',
        title: 'Multisig setup by QR codes',
        body: [
            'In the TAOApp extension, open the multisig’s menu and choose Share multisig setup. Make the setup with a passphrase, then choose Share via QR code.',
            'Scan the codes here until every part is in, then type the passphrase the co-signer gave you apart from the codes.',
        ],
    },
    'pure-proxy': {
        tone: 'help',
        title: 'Pure proxy',
        body: [
            'A pure proxy is an account with no key of its own. It is controlled only through its proxies — at first, the account that created it.',
            'Its full-control proxies can be changed without moving the account, which keeps its address and history.',
        ],
    },
    'pure-creation-point': {
        tone: 'help',
        title: 'Keep the creation point',
        body: [
            'Removing a pure proxy later needs the block and the transaction it was created in. TAOApp keeps them on this phone and in your backup.',
        ],
    },
    'pure-stop-following': {
        tone: 'warning',
        title: 'Stop following this pure proxy',
        body: [
            'TAOApp stops looking for this creation, and this account can create another pure proxy. Nothing changes on the chain.',
            'If the creation still goes through, the pure proxy exists and its deposit stays reserved. One with full control can be added with Add existing pure proxy.',
        ],
    },
    'pure-add-existing': {
        tone: 'help',
        title: 'Add an existing pure proxy',
        body: [
            'A pure proxy made elsewhere can be used from this phone when one of your accounts or multisigs is its full-control proxy.',
            'It is kept with its creation point: the account that created it, its index, and the block and transaction it was created in. TAOApp derives the address from them, so a wrong field is caught before anything is kept.',
            'Paste the creation point another wallet exported, or enter the creation block and TAOApp reads the rest from the chain. An explorer’s extrinsic id (block-index) narrows it to one transaction.',
        ],
    },
    'pure-hand-over': {
        tone: 'help',
        title: 'Transfer ownership',
        body: [
            'Transferring ownership makes another account the pure proxy’s full-control proxy. It takes two signatures: one funds the pure proxy, the next adds the new full-control proxy and then removes the old one.',
            'The pure proxy needs enough TAO to reserve the new full-control proxy’s deposit and stay open. The deposit made when it was created stays reserved on the account that created it until the pure proxy is removed.',
            'Transfer it only to an account you control. The new full-control proxy can do everything the pure proxy can, and an account that is not on this phone cannot be used from here.',
        ],
    },
    'pure-remove-from-phone': {
        tone: 'warning',
        title: 'Pure proxy off this phone',
        body: [
            'The pure proxy stays on chain with what it holds, and its proxies keep working. Only this phone forgets it.',
            'Removing it on chain later needs its creation point: the block and the transaction it was created in. Export the creation point before you remove it here, or keep a backup that holds it.',
        ],
    },
    'remove-key-dependents': {
        tone: 'warning',
        title: 'What depends on this account',
        body: [
            'Pure proxies it created and multisigs it signs for keep working on chain. This phone can no longer sign for them with this account.',
            'An account this phone reaches only through it can still be viewed here, but not signed for.',
        ],
    },
    'pure-kill': {
        tone: 'warning',
        title: 'Remove a pure proxy',
        body: [
            'Removing a pure proxy ends it for good: nobody can sign for it again. TAOApp offers it only once the account holds nothing.',
        ],
    },
    'kill-no-any-route': {
        tone: 'help',
        title: 'No full-control route',
        body: [
            'Removing a pure proxy must be signed by one of its Any proxies. None of them can be reached from this phone.',
        ],
    },
    'give-up-multisig-only': {
        tone: 'help',
        title: 'Only through a multisig',
        body: [
            'This phone can reach this proxy only through a multisig. A proxy cannot be ended that way here.',
            'The account that owns it can remove the proxy directly.',
        ],
    },
    'kill-multisig-only': {
        tone: 'help',
        title: 'Only through a multisig',
        body: [
            'A pure proxy cannot be removed through a multisig here. This phone could not check what it still holds.',
            'Use a full-control proxy instead.',
        ],
    },
    'kill-creation-unverified': {
        tone: 'help',
        title: 'Creation point not confirmed',
        body: [
            'This phone holds no confirmed creation point for this pure proxy, so the chain would refuse the removal.',
            'Add its creation point — pasted from the extension, typed, or found from its creation block. It is kept once it gives this address.',
        ],
    },
    'kill-announcements-open': {
        tone: 'help',
        title: 'Announcements are open',
        body: [
            'A proxy has announced a call for this pure proxy. Wait until it runs, or end it from its item in Pending.',
        ],
    },
    'remove-last-controller': {
        tone: 'warning',
        title: 'Its last full-control proxy',
        body: [
            'This would leave the account with no full-control proxy, and this phone holds no key for the account itself. If the account has a key of its own, its owner can still end this proxy; a multisig’s signatories can too. A pure proxy has no key: without a full-control proxy, nobody could add a full-control proxy to it again or remove it, its creation deposit would stay reserved, and only proxies of other types could still act for it.',
            'Add another full-control proxy first (Add account → Add Proxy), or transfer the pure proxy’s ownership to another account.',
        ],
    },
    'kill-proxies-changed': {
        tone: 'help',
        title: 'More than one proxy',
        body: [
            'A pure proxy can be removed only with exactly one proxy left, holding its creation deposit. Remove the others under Proxy delegates on its page first.',
        ],
    },
    'kill-controls': {
        tone: 'help',
        title: 'It controls an account',
        body: [
            'An account on this phone made this pure proxy its proxy. Removed, the pure proxy could no longer act for it. Remove that proxy first.',
        ],
    },
    'kill-signatory': {
        tone: 'help',
        title: 'It signs for a multisig',
        body: [
            'This pure proxy is a signatory of a multisig on this phone. Removed, it could never approve for that multisig again.',
        ],
    },
    'kill-holds-balance': {
        tone: 'help',
        title: 'It still holds TAO',
        body: [
            'Send all of its free TAO out first. TAO it has reserved or frozen must be released first: end what holds it.',
        ],
    },
    'kill-holds-stake': {
        tone: 'help',
        title: 'It still has stake',
        body: ['The pure proxy still has stake. Unstake all of it first.'],
    },
    'kill-holds-hotkeys': {
        tone: 'help',
        title: 'It owns hotkeys',
        body: ['The pure proxy still owns hotkeys. Move them to another coldkey first.'],
    },
    'kill-holds-subnet': {
        tone: 'help',
        title: 'It owns a subnet',
        body: ['The pure proxy still owns a subnet. Transfer its ownership first.'],
    },
    'kill-holds-lease': {
        tone: 'help',
        title: 'Part of a subnet lease',
        body: ['The pure proxy takes part in a subnet lease. Wait until it ends first.'],
    },
    'kill-holds-crowdloan': {
        tone: 'help',
        title: 'It is in a crowdloan',
        body: ['The pure proxy created or contributed to a crowdloan. Withdraw from it first.'],
    },
    'account-reserved': {
        tone: 'help',
        title: 'Reserved',
        body: [
            'TAO the chain holds back for what this account keeps open: its proxy list, a pure proxy it spawned, an operation it opened or an announcement it made. It comes back when that is closed.',
        ],
    },
    'account-acts-for': {
        tone: 'help',
        title: 'Accounts it acts for',
        body: [
            'The accounts on this phone that made this one their delegate: it can act for them, within the type of each relation.',
        ],
    },
    'proxy-not-found': {
        tone: 'warning',
        title: 'Proxy not found on chain',
        body: [
            'The chain no longer holds this proxy: it was removed here, from another wallet, or by someone else.',
            'It signs nothing now. Its record stays on this phone so you can see what changed.',
            'To forget it, tap Edit beside Proxy delegates, then Forget — or swipe its row. That removes it from this phone only, not from the chain.',
        ],
    },
    'pure-gone': {
        tone: 'warning',
        title: 'This pure proxy is gone',
        body: [
            'The chain holds no proxy for this pure proxy: it was killed, or every proxy it had was removed.',
            'Nothing can sign for it any more.',
            'Remove it from this phone when you no longer need its record.',
        ],
    },
} as const satisfies Record<string, HelpTopic>;

/**
 * One-line guidance a screen draws in place rather than behind a (?): short enough to
 * read at a glance, kept here with the topics so the app's explanatory copy has one home.
 */
export const inlineHints = {
    'table-simple-columns': 'Name, Price and one column of your choice.',
    'table-rotate': 'Turn your phone sideways to see more columns.',
    'table-swipe': 'Swipe to see more subnet data',
    'table-swipe-dismiss': 'Tap or swipe to dismiss',
} as const;

export type HelpTopicId = keyof typeof helpTopics;

export function helpTopic(id: HelpTopicId): HelpTopic {
    return helpTopics[id];
}

/**
 * Several topics behind one (!) (one mark beside a title, 2026-10-22): each topic's
 * title then its paragraphs, in the order given; a warning if any of them warns.
 */
export function combinedHelp(ids: readonly HelpTopicId[]): HelpContent {
    const topics = ids.map(helpTopic);
    return {
        tone: topics.some(topic => topic.tone === 'warning') ? 'warning' : 'help',
        title: 'Before you act',
        body: topics.flatMap(topic => [topic.title, ...topic.body]),
    };
}
