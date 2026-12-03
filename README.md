# CyberDeck AI

Локальная web-панель и Expo Go клиент для моделей Ollama на Radxa A7A. Запросы идут с устройства по LAN/Tailscale на сервер приложения, далее через loopback на Ollama (`127.0.0.1:11434`) и возвращаются клиенту. Облачного API в пути нет.

## Проекты

- `web/` — React + TypeScript, Vite web интерфейс.
- `mobile/` — Expo Go / React Native приложение.
- `server.py` — статический сервер/API и очередь генерации с продолжением после закрытия клиента.
- `deploy/install-radxa.sh` — обновляет установленную копию без перезаписи Ollama или пользовательских чатов.

## Обновление на Radxa по SSH

Первый раз (как пользователь `just_alim`):

```bash
git clone https://github.com/Just2Alim/Radxa-A7A-CybeDeck-AI.git ~/CyberDeck-AI
cd ~/CyberDeck-AI
sudo ./deploy/install-radxa.sh
```

Дальнейшие обновления:

```bash
cd ~/CyberDeck-AI
git pull --ff-only
sudo ./deploy/install-radxa.sh
```

Скрипт устанавливает API в `/opt/radxa-chat`, Expo JS в `/opt/radxa-chat-mobile`, перезапускает оба systemd сервиса. Перед обновлением он заменяет скомпилированную web папку без старых hashed assets.

## Место на SD карте

- Состояние текущих/недавно завершённых генераций лежит в `/run/cyberdeck-ai` (RAM/tmpfs), оно исчезает после перезапуска сервера/устройства.
- Удалён stdout сервисов, HTTP запросы не записываются в логи. Ошибки systemd остаются в журнале для диагностики.
- Чаты и настройки темы хранятся на телефоне или в браузере, серверная постоянная история не создаётся.
- `node_modules/`, Metro/Vite кэши и `.expo/` не входят в Git. Установленные зависимости остаются в существующем каталоге мобильного проекта и не скачиваются при каждом обновлении.

## Локальная разработка

Web: `cd web && npm ci && npm run build`.
Mobile: `cd mobile && npm ci && npx expo start --lan`.
