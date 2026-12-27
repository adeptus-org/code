import { Effect, Layer, Schema } from "effect"
import { HttpServer } from "effect/http"
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api"
import * as Domain from "@alchemy.run/domain"
import { toHttpApi } from "@alchemy.run/domain/Http"
import { CrewId } from "../../domain/Crew/Crew.id"
import { OfConversation } from "../../domain/OfConversation.middleware"
import { PersonApi } from "../../domain/PersonApi.api"
import { sameApp } from "./routes.server"
import { Turns } from "./turns.server"

// What the person does to the domain: through the forms and pages, which call it in process, and over HTTP.

/** The part of a command that says whose crew it is about. */
const About = Schema.Struct({ input: Schema.Struct({ crew: CrewId }) })
const aboutCrew = Schema.is(About)
export const ofConversation = Layer.effect(OfConversation, Effect.map(Turns, (turns) =>
  (command, { payload }) => aboutCrew(payload) ? Effect.andThen(turns.knowCrew(payload.input.crew), command) : Effect.die(new Error("The command names no crew."))))

const http = toHttpApi(PersonApi, { expose: ["SetJob", "SaveJob", "DropJob", "KeepCrew", "KeepJobs", "CrewJobs.get", "CrewJobs.watch", "UsualJobs.get", "UsualJobs.watch"] })
const prefix = "/api/person"
const api = HttpApi.make("AdeptusCode").add(http.group.prefix(prefix)).annotate(OpenApi.Title, "Adeptus Code").annotate(OpenApi.Description, PersonApi.annotations.description ?? "")
/** The same as plain HTTP, for a script on this computer: `POST /api/person/SetJob`, `GET /api/person/CrewJobs/:id`, and
 * `/api/person/openapi.json` with all of it. As with the rest, a request says that it comes from this app. */
export const personRoutes = HttpApiBuilder.layer(api, { openapiPath: `${prefix}/openapi.json` }).pipe(
  Layer.provide(http.layerFor(api)),
  Layer.provide(ofConversation),
  Layer.provide(HttpServer.layerServices),
  Layer.provide(sameApp),
)

/** The client for the forms and pages. A page reads the views right after a form changed them, so its commands wait for those. */
export const personLayer = PersonApi.layerClientInProcess.pipe(
  Layer.provide(Layer.succeed(Domain.DefaultConsistency, "strong")),
  Layer.provide(ofConversation),
)
