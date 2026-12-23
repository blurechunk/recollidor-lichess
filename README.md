# Recol·lector de retransmissions de Lichess

Programa que recull partides de retransmissions de [Lichess](https://lichess.org) per a l'eina de preparació de partides
d'un club d'escacs, sense ànim de lucre. Corre a GitHub Actions i desa el resultat en una base de dades pròpia
(Cloudflare D1).

- **Fonts**: els arxius mensuals oficials de retransmissions ([database.lichess.org](https://database.lichess.org)) i les
  retransmissions de la comunitat jugades a Espanya, a través de l'API de Lichess. Les partides són de Lichess i dels
  seus organitzadors, sota llicència [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- **Ús respectuós de l'API**: una sola crida cada vegada, ritme i pressupost per tipus de crida, espera després de cada
  429 i cursor entre execucions (`recollidor/lichess-client.mjs`). El User-Agent porta el compte de Lichess de contacte.
- **Registres**: només xifres (cap nom de jugador ni de torneig).
- **Secrets**: `PORTA` (adreça de la porta de la base) i `LICHESS_TOKEN` (permís `study:read`). Cap clau de la base: la porta
  comprova la identificació que GitHub signa per a cada execució (`id-token`).

Aquest repo és una còpia publicada: el codi es manté en un altre lloc i aquí s'hi publica tal qual. No s'hi accepten
canvis ni *pull requests*.
