# Ljudpaket från Lichess

Ljuden i mapparna `sfx`, `piano`, `nes` och `futuristic` är gjorda av **Enigmahack**
(https://github.com/Enigmahack) och kommer från Lichess källkod (lila):

- Källa: https://github.com/lichess-org/lila/tree/4ee0c580f9317aa7f97e0a1e5f0c5f12f71b9af6/public/sound
- Licens: GNU Affero General Public License, version 3 eller senare (AGPLv3+), enligt lilas `COPYING.md`
  (kopia i `lila-COPYING.md`). Licenstexten finns i `LICENSE-AGPL-3.0.txt`.

Filerna är oförändrade. Bara filer som ligger i själva paketmappen har tagits med (Move, Capture, Check,
GenericNotify, LowTime, Victory, Defeat, Draw). Filer som i lila är länkar till paketet `standard`
(t.ex. Error och OutOfBound) har inte tagits med: enligt `COPYING.md` är de övriga ljuden i `public/sound` inte fria,
så deras licens är oklar. Där använder Schackreview sina egna ljud i stället.

Paketet `lisp` har inte tagits med (CC BY-NC-SA 4.0), inte heller `standard`, `robot`, `woodland`, `instrument` eller `other`.
