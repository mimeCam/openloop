# Idées

## Qu'est-ce qu'une idée ?

Une note brute sur quelque chose que vous voulez voir construit — tapée dans la cellule d'un projet sur la page d'accueil, avec vos propres mots, puis oubliée.

Une idée n'est ni une tâche ni un ticket. C'est une direction. OpenLoop la fait passer de 0 à 100 tout seul : il décide du prochain petit morceau de travail, le fait, note ce qui s'est passé, et recommence — une micro-tâche à la fois, sur tous vos projets, en round-robin — jusqu'à ce que l'idée soit réellement terminée. Alors il s'arrête, marque l'idée **DONE**, et vous prévient.

Vous tirez et vous oubliez. Pas de babysitting, pas de triage de tickets, pas de « que devrais-je demander ensuite ? ».

## La vie d'une idée

1. **Vous l'écrivez.** Texte brut, un seul champ. Choisissez lequel des workflows du projet doit s'en occuper — c'est la dernière décision que vous prenez. Tirez le coin du champ vers le bas pour voir toute la pensée d'un coup.
2. **Elle rejoint la file.** Chaque idée de la machine tourne : une à la fois, la moins récemment touchée en premier, pour que rien ne meure de faim.
3. **Chaque tour est trois petites passes d'agent :**
   - **Ask** — l'agent propre du workflow lit l'idée et les dernières étapes (dès qu'il y en a plus, toute la trace attend dans un fichier en lecture seule qu'il peut ouvrir avant de décider), et nomme la prochaine *micro-tâche* : un petit morceau de travail concret et utile.
   - **Do** — cette micro-tâche s'exécute comme une vraie exécution de workflow (journaux, historique, notifications — tout le nécessaire).
   - **Minimize** — la sortie de l'exécution est distillée en une courte note de statut : un verdict et, quand l'exécution confie du travail à quelqu'un, une phrase nommant qui possède la prochaine pièce et pourquoi elle compte — pour que le tour suivant lise une trace plutôt qu'un roman.
4. **Puis le done check** — une passe de plus, une seule question : *l'idée elle-même est-elle entièrement implémentée, de bout en bout, dans ce projet ?* L'agent répond par une seule lettre : `Y` ou `N`.
   - `N` → l'idée reste dans la rotation et reçoit une autre micro-tâche au tour suivant.
   - `Y` → l'idée est retirée : **DONE**, hors de la rotation pour de bon, plus rien n'est jamais planifié pour elle.
5. **Vous êtes informé.** Une idée terminée apparaît sur l'écran des notifications — « Idea finished », avec vos propres mots en corps — et sur une carte verte **DONE** en bas de la file des idées.

## Pourquoi un done check séparé ?

Parce que « cette étape a-t-elle marché ? » et « la fonctionnalité est-elle terminée ? » sont deux questions différentes — et seule la seconde vous permet d'arrêter de faire attention.

Le check est délibérément biaisé vers **N**. Une idée gardée à tort coûte une micro-tâche de plus ; une idée retirée à tort resterait là, inachevée, jusqu'à ce que vous le remarquiez. Donc tout ce qui est ambigu — une réponse bavarde, un timeout, un doute — se lit comme « pas encore terminé » et l'idée continue de tourner.

Le check regarde le projet, pas les notes : les notes enregistrent ce qu'une exécution a *tenté*, jamais ce que le code *est*. L'agent a le dépôt sous la main et il lui est dit de l'utiliser.

## Les états

| état | signification |
|---|---|
| `idle` | dans la rotation, attend son tour |
| `running` | un tour est en cours (revendiqué par un exécuteur) |
| `paused` | vous l'avez mise de côté — elle reste hors de la rotation jusqu'à la reprise |
| `done` | le done check l'a retirée — terminal, plus jamais planifiée |

Tout vit dans le propre fichier de l'idée sous `.openloop/ideas/` — le fichier est l'état, donc plusieurs machines partageant un même dossier de projets voient les mêmes faits, et rien n'est perdu lors d'un redémarrage.

**En cours sur une autre machine.** Une idée dont le tour appartient à une autre machine est listée sur sa propre étagère — **elsewhere · running on another machine** — avec un badge `RUNNING ELSEWHERE`, une puce `machine · <id>` qui nomme le propriétaire et l'heure de sa revendication. Elle ne se met pas en pause d'ici (mettez-la en pause sur la machine qui tient le tour), elle ne prend jamais la place de cette machine, et elle revient dans sa rotation dès que l'autre machine libère le tour. Une revendication de plus de 16 heures n'est pas un verrou : cette machine reprend l'idée à son prochain tour.

## Les leviers que vous gardez

- **Mettre en pause / reprendre une idée** — le levier sur sa carte dans la file.
- **Geler les idées de tout un projet** — la bascule Ideas sur la cellule de la page d'accueil ; les autres projets continuent de tourner.
- **Mettre le moteur en pause** — le levier global de la machine dans le rail d'en-tête de la file : aucun nouveau tour ne démarre, un tour en cours se termine d'abord.
- **Reprendre une idée DONE** — si le done check s'est trompé, `POST /api/instances/:id/ideas/:iid/resume` la remet directement dans la rotation.

C'est bien là le point : par défaut vous ne faites rien, et les issues de secours sont toujours là quand vous n'êtes pas d'accord.
