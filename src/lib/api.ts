/** Перевод кодов ошибок сервера в понятный русский текст */
const MESSAGES: Array<[string, string]> = [
  ['account_banned', 'Аккаунт заблокирован'],
  ['account_frozen', 'Аккаунт заморожен: операции недоступны'],
  ['blocked_by_user', 'Пользователь ограничил вам доступ к себе'],
  ['target_protected', 'Нельзя применить это к пользователю с таким или более высоким рангом'],
  ['reason_required', 'Укажите причину (минимум 3 символа)'],
  ['invalid_duration', 'Срок должен быть от 1 минуты до 10 лет'],
  ['invalid_target', 'Это действие нельзя применить к данному объекту'],
  ['user_not_found', 'Пользователь не найден'],
  ['rate_limited', 'Слишком часто. Попробуйте позже'],
  ['rate_limit_exceeded', 'Слишком быстро. Подождите несколько секунд'],
  ['insufficient_funds', 'Недостаточно средств'],
  ['invalid_amount', 'Некорректная сумма'],
  ['already_pending', 'Заявка уже на рассмотрении'],
  ['already_verified', 'Аккаунт уже подтверждён'],
  ['cooldown', 'Повторную заявку можно подать через 7 дней после отказа'],
  ['reply_required', 'Напишите ответ'],
  ['username_required', 'Сначала выберите юзернейм'],
  ['name_required', 'Введите имя'],
  ['forbidden', 'Недостаточно прав'],
  ['row-level security', 'Действие запрещено: возможно, вы ограничены или заблокированы'],
  ['not_authenticated', 'Войдите заново'],
  ['empty_post', 'Напишите текст или добавьте вложение'],
  ['body_too_long', 'Слишком длинный текст (максимум 4000 символов)'],
  ['adult_required', 'Для публикации 18+ подтвердите возраст'],
  ['invalid_media', 'Недопустимое вложение'],
  ['too_many_media', 'Не больше 10 файлов'],
  ['media_and_poll', 'Нельзя прикрепить файлы к опросу'],
  ['invalid_poll', 'Опрос: нужен вопрос и от 2 до 10 вариантов'],
  ['poll_closed', 'Опрос завершён'],
  ['invalid_option', 'Недопустимый вариант ответа'],
  ['already_reposted', 'Вы уже сделали репост этой публикации'],
  ['cannot_repost_own', 'Нельзя сделать репост своей публикации'],
  ['post_not_found', 'Публикация недоступна'],
  ['comment_not_found', 'Комментарий недоступен'],
  ['invalid_comment', 'Комментарий пустой или слишком длинный'],
  ['invalid_kind', 'Это действие недоступно для этого типа чата'],
  ['invalid_title', 'Название: от 1 до 64 символов'],
  ['invalid_description', 'Описание: не больше 500 символов'],
  ['invalid_role', 'Недопустимая роль'],
  ['too_many_members', 'Слишком много участников за один раз'],
  ['chat_not_found', 'Чат не найден или ссылка больше не действует'],
  ['chat_banned', 'Вас удалили из этого чата'],
  ['chat_full', 'В чате нет свободных мест'],
  ['owner_cannot_leave', 'Владелец не может выйти: передайте владение или удалите чат'],
  ['message_not_found', 'Сообщение не найдено'],
  ['video_too_big', 'Видео больше 50 МБ'],
  ['account_restricted', 'Вам запрещено публиковать и писать'],
  ['gift_not_found', 'Подарок недоступен'],
  ['sold_out', 'Этот подарок распродан'],
  ['invalid_recipient', 'Нельзя подарить этому пользователю'],
  ['message_too_long', 'Сообщение длиннее 200 символов'],
  ['already_upgraded', 'Подарок уже улучшен'],
  ['gift_listed', 'Сначала снимите подарок с продажи'],
  ['upgrade_required', 'На продажу можно выставить только улучшенный подарок'],
  ['invalid_price', 'Цена: от 10 звёзд'],
  ['not_for_sale', 'Этот лот уже недоступен'],
  ['own_item', 'Это ваш лот'],
  ['price_changed', 'Цена изменилась. Обновите список'],
  ['number_not_found', 'Номер недоступен'],
  ['too_many_pinned', 'Закрепить можно не больше 6 подарков'],
  ['blocked', 'Пользователь ограничил вам доступ к себе'],
]

export function errText(error: { message?: string } | null | undefined, fallback = 'Не удалось выполнить действие'): string {
  const m = error?.message ?? ''
  for (const [key, text] of MESSAGES) if (m.includes(key)) return text
  if (/failed to fetch|network|load failed/i.test(m)) return 'Нет соединения с сервером'
  return fallback
}

export const USERNAME_HELP: Record<string, string> = {
  ok: 'Свободен',
  same: 'Это ваш текущий юзернейм',
  invalid: 'Только латиница, цифры и «_». Начинается с буквы, без «__» и без «_» в конце. До 32 символов',
  reserved: 'Этот юзернейм зарезервирован',
  collectible: 'Коллекционный юзернейм: занять нельзя, его можно купить на маркете',
  too_short: 'Минимум 5 символов. Более короткие юзернеймы — коллекционные',
  taken: 'Юзернейм занят',
  quarantine: 'Юзернейм недавно освободился и временно недоступен',
}

export const REPORT_REASONS: Array<[string, string]> = [
  ['spam', 'Спам'],
  ['scam', 'Мошенничество'],
  ['harassment', 'Оскорбления и травля'],
  ['violence', 'Насилие'],
  ['porn', 'Порнография'],
  ['child_safety', 'Угроза безопасности детей'],
  ['illegal', 'Незаконный контент'],
  ['impersonation', 'Выдаёт себя за другого'],
  ['other', 'Другое'],
]

export const REASON_LABEL: Record<string, string> = Object.fromEntries(REPORT_REASONS)

export const PERMISSION_LABEL: Record<string, string> = {
  sanction_ban: 'Банить',
  sanction_mute: 'Запрещать писать (мут)',
  sanction_freeze: 'Замораживать аккаунты',
  lift_sanction: 'Снимать санкции',
  view_reports: 'Видеть жалобы',
  resolve_reports: 'Закрывать жалобы',
  review_verification: 'Рассматривать заявки на галочку',
  set_verified: 'Выдавать и снимать галочку',
  view_users: 'Искать пользователей и видеть балансы',
  manage_support: 'Отвечать в поддержке',
  view_audit: 'Видеть журнал действий',
  manage_usernames: 'Назначать коллекционные юзернеймы',
  delete_content: 'Удалять публикации и комментарии',
}

export const ROLE_LABEL: Record<string, string> = {
  creator: 'Создатель',
  admin: 'Администратор',
  moderator: 'Модератор',
}
