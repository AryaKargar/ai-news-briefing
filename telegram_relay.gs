/** @OnlyCurrentDoc */

const TELEGRAM_TIME_ZONE = 'Asia/Tehran';
const TELEGRAM_BOT_USERNAME = 'YOUR_BOT_USERNAME';
const TELEGRAM_MESSAGE_LIMIT = 4096;
const PAIRING_TTL_SECONDS = 1800;
const UPDATE_OFFSET_TTL_MS = 6 * 24 * 60 * 60 * 1000;
const SUBSCRIBER_PREFIX = 'TELEGRAM_SUBSCRIBER_';
const DELIVERY_BATCH_SIZE = 20;
const RESEND_BUTTON = 'Resend today’s briefing';
const BRIEFING_KEYBOARD = {
  keyboard: [[{ text: RESEND_BUTTON }]],
  resize_keyboard: true,
  is_persistent: true,
};

// Store TELEGRAM_BOT_TOKEN in Script Properties. Run this function, open the
// logged link and tap Start, then run the function again.
function pairTelegramBot() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const settings = PropertiesService.getScriptProperties();
    const token = getBotToken(settings);
    const pairedChat = settings.getProperty('TELEGRAM_CHAT_ID');
    if (pairedChat) {
      initializeSubscribers(settings, pairedChat);
      installDeliveryTrigger(settings);
      console.log('Telegram subscriptions and the delivery timer are ready.');
      return;
    }

    const bot = telegramRequest(token, 'getMe', {});
    if (bot.username?.toLowerCase() !== TELEGRAM_BOT_USERNAME.toLowerCase()) {
      throw new Error(`The saved token must belong to @${TELEGRAM_BOT_USERNAME}.`);
    }

    const now = Math.floor(Date.now() / 1000);
    const expires = Number(settings.getProperty('PAIRING_EXPIRES'));
    const code = settings.getProperty('PAIRING_CODE');
    if (!code || expires <= now) {
      const newCode = Utilities.getUuid();
      settings.setProperties({
        PAIRING_CODE: newCode,
        PAIRING_EXPIRES: String(now + PAIRING_TTL_SECONDS),
      });
      showPairingLink(newCode);
      return;
    }

    const updates = telegramRequest(token, 'getUpdates', {
      allowed_updates: ['message'],
      timeout: 0,
    });
    const match = updates.find(({ message }) =>
      message && message.chat.type === 'private' &&
      message.date >= expires - PAIRING_TTL_SECONDS && message.text?.trim() === `/start ${code}`
    );
    if (!match) {
      showPairingLink(code);
      return;
    }

    const chatId = String(match.message.chat.id);
    sendTelegramMenu(token, chatId);
    settings.setProperty('TELEGRAM_CHAT_ID', chatId);
    settings.deleteProperty('PAIRING_CODE');
    settings.deleteProperty('PAIRING_EXPIRES');
    initializeSubscribers(settings, chatId);
    installDeliveryTrigger(settings);
  } finally {
    lock.releaseLock();
  }
}

function showPairingLink(code) {
  console.log(`Open https://t.me/${TELEGRAM_BOT_USERNAME}?start=${code}, tap Start, then run pairTelegramBot again.`);
}

function installDeliveryTrigger(settings) {
  const previous = ScriptApp.getProjectTriggers().filter(
    trigger => trigger.getHandlerFunction() === 'deliverMorningBriefing'
  );
  if (previous.length === 1 && settings.getProperty('TELEGRAM_TRIGGER_MINUTES') === '1') {
    return;
  }
  ScriptApp.newTrigger('deliverMorningBriefing').timeBased().everyMinutes(1).create();
  previous.forEach(trigger => ScriptApp.deleteTrigger(trigger));
  settings.setProperty('TELEGRAM_TRIGGER_MINUTES', '1');
}

function deliverMorningBriefing() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const settings = PropertiesService.getScriptProperties();
    const ownerChat = settings.getProperty('TELEGRAM_CHAT_ID');
    if (!ownerChat || Date.now() < Number(settings.getProperty('TELEGRAM_RETRY_AT'))) return;

    const enabledAt = initializeSubscribers(settings, ownerChat);
    const today = Utilities.formatDate(new Date(), TELEGRAM_TIME_ZONE, 'yyyy-MM-dd');
    const token = getBotToken(settings);
    const edition = readReadyEdition(today);
    try {
      try {
        processTelegramRequests(settings, token, ownerChat, today, edition, enabledAt);
      } catch (error) {
        if (error.telegramStatus === 429) throw error;
        console.warn('Telegram requests could not be processed and will be retried.');
      }
      if (edition.text) deliverToSubscribers(settings, token, ownerChat, today, edition);
    } catch (error) {
      if (error.telegramStatus !== 429) throw error;
      settings.setProperty('TELEGRAM_RETRY_AT', String(Date.now() + error.retryAfter * 1000));
      console.warn('Telegram rate limited delivery. The timer will retry.');
    }
  } finally {
    lock.releaseLock();
  }
}

function initializeSubscribers(settings, ownerChat) {
  const existing = Number(settings.getProperty('TELEGRAM_SUBSCRIPTIONS_ENABLED_AT'));
  if (existing) return existing;
  const enabledAt = Math.floor(Date.now() / 1000);
  settings.setProperties({
    TELEGRAM_SUBSCRIPTIONS_ENABLED_AT: String(enabledAt),
    [SUBSCRIBER_PREFIX + ownerChat]: settings.getProperty('LAST_TELEGRAM_BRIEFING_DATE') || '-',
  });
  return enabledAt;
}

function readReadyEdition(today) {
  const text = DocumentApp.getActiveDocument().getBody().getText().trim();
  const publicHeader = `NEWS UPDATE PUBLIC READY ${today}\n`;
  const privateHeader = `NEWS UPDATE READY ${today}\n`;
  if (text.startsWith(publicHeader)) return { text: text.slice(publicHeader.length).trim(), isPublic: true };
  return { text: text.startsWith(privateHeader) ? text.slice(privateHeader.length).trim() : '', isPublic: false };
}

function processTelegramRequests(settings, token, ownerChat, today, edition, enabledAt) {
  const lastUpdate = Number(settings.getProperty('TELEGRAM_LAST_UPDATE_AT'));
  // After a week without updates Telegram can restart the sequence at a random ID.
  const offset = Date.now() - lastUpdate < UPDATE_OFFSET_TTL_MS
    ? Number(settings.getProperty('TELEGRAM_UPDATE_OFFSET')) : 0;
  const updates = telegramRequest(token, 'getUpdates', {
    offset,
    limit: DELIVERY_BATCH_SIZE,
    allowed_updates: ['message'],
    timeout: 0,
  });
  for (const update of updates) {
    const message = update.message;
    if (message?.chat.type === 'private' && message.date >= enabledAt) {
      const chatId = String(message.chat.id);
      const key = SUBSCRIBER_PREFIX + chatId;
      try {
        handleTelegramRequest(settings, token, chatId, key, ownerChat, today, edition, message.text?.trim());
      } catch (error) {
        if (!error.chatUnavailable) throw error;
        settings.deleteProperty(key);
      }
    }
    settings.setProperties({
      TELEGRAM_UPDATE_OFFSET: String(update.update_id + 1),
      TELEGRAM_LAST_UPDATE_AT: String(Date.now()),
    });
  }
}

function handleTelegramRequest(settings, token, chatId, key, ownerChat, today, edition, text) {
  const command = text?.toLowerCase().replace('@' + TELEGRAM_BOT_USERNAME.toLowerCase(), '');
  const subscription = settings.getProperty(key);
  if (command === '/start') {
    if (!subscription) settings.setProperty(key, '-');
    sendTelegramMenu(token, chatId);
  } else if (command === '/stop') {
    settings.deleteProperty(key);
    sendTelegramText(token, chatId, 'Subscription stopped. Send /start to join again.', { remove_keyboard: true });
  } else if (text === RESEND_BUTTON || command === '/today') {
    if (!subscription) {
      sendTelegramText(token, chatId, 'Send /start to subscribe to News Update.', { remove_keyboard: true });
    } else if (edition.text && (edition.isPublic || chatId === ownerChat)) {
      sendTelegramBriefing(token, chatId, today, edition.text);
      if (subscription !== today) settings.setProperty(key, today);
    } else {
      sendTelegramText(token, chatId, 'Today’s briefing is still pending. Try again after it arrives.');
    }
  }
}

function deliverToSubscribers(settings, token, ownerChat, today, edition) {
  const properties = settings.getProperties();
  const pending = Object.keys(properties).filter(key =>
    key.startsWith(SUBSCRIBER_PREFIX) && properties[key] !== today &&
    (edition.isPublic || key === SUBSCRIBER_PREFIX + ownerChat)
  ).sort();
  const cursor = settings.getProperty('TELEGRAM_BROADCAST_CURSOR') || '';
  const start = Math.max(0, pending.findIndex(key => key > cursor));
  const batch = pending.slice(start).concat(pending.slice(0, start)).slice(0, DELIVERY_BATCH_SIZE);
  let delivered = 0;
  for (const key of batch) {
    try {
      sendTelegramBriefing(token, key.slice(SUBSCRIBER_PREFIX.length), today, edition.text);
      settings.setProperty(key, today);
      delivered++;
    } catch (error) {
      if (error.telegramStatus === 429) throw error;
      if (error.chatUnavailable) settings.deleteProperty(key);
      else console.warn('A subscriber delivery failed and will be retried.');
    }
    settings.setProperty('TELEGRAM_BROADCAST_CURSOR', key);
  }
  if (delivered) console.log(`Delivered the ${today} briefing to ${delivered} subscriber(s).`);
}

function sendTelegramMenu(token, chatId) {
  sendTelegramText(token, chatId,
    'You’re subscribed to the daily News Update. Use the button to get today’s briefing, or send /stop to unsubscribe.');
}

function sendTelegramBriefing(token, chatId, today, briefing) {
  if (briefing.length <= TELEGRAM_MESSAGE_LIMIT) {
    return sendTelegramText(token, chatId, briefing);
  }
  return telegramRequest(token, 'sendDocument', {
    chat_id: chatId,
    caption: `Morning AI and Software Briefing · ${today}`,
    document: Utilities.newBlob(briefing, 'text/plain', `news-update-${today}.txt`),
    reply_markup: JSON.stringify(BRIEFING_KEYBOARD),
  }, true);
}

function getBotToken(settings) {
  const token = (settings.getProperty('TELEGRAM_BOT_TOKEN') || '').trim();
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('Set TELEGRAM_BOT_TOKEN in Script Properties.');
  }
  return token;
}

function sendTelegramText(token, chatId, text, keyboard = BRIEFING_KEYBOARD) {
  return telegramRequest(token, 'sendMessage', {
    chat_id: chatId,
    text,
    link_preview_options: { is_disabled: true },
    reply_markup: keyboard,
  });
}

function telegramRequest(token, method, payload, multipart = false) {
  const request = { method: 'post', muteHttpExceptions: true };
  if (multipart) {
    request.payload = payload;
  } else {
    request.contentType = 'application/json';
    request.payload = JSON.stringify(payload);
  }
  let response;
  try {
    response = UrlFetchApp.fetch(`https://api.telegram.org/bot${token}/${method}`, request);
  } catch {
    throw new Error(`Telegram ${method} could not be reached.`);
  }
  const status = response.getResponseCode();
  if (status < 200 || status >= 300) {
    const error = new Error(`Telegram ${method} returned HTTP ${status}.`);
    error.telegramStatus = status;
    error.retryAfter = 60;
    error.chatUnavailable = status === 403;
    try {
      const details = JSON.parse(response.getContentText());
      error.retryAfter = Number(details.parameters?.retry_after) || 60;
      if (status === 400 && /chat not found|user is deactivated/i.test(details.description || '')) {
        error.chatUnavailable = true;
      }
    } catch {
      // The HTTP status is sufficient when the error body is not JSON.
    }
    throw error;
  }
  const data = JSON.parse(response.getContentText());
  if (!data.ok) throw new Error(`Telegram ${method} failed.`);
  return data.result;
}
