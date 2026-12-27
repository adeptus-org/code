import { Schema } from "effect"
import * as RpcMiddleware from "effect/rpc/RpcMiddleware"
import * as Domain from "@alchemy.run/domain"
import { NotOnServer } from "./Crew/NotOnServer.rejection"

export class HelperHasNoCrew extends Domain.Rejection("HelperHasNoCrew", { message: Schema.String }, { httpApiStatus: 409, description: "The thread is a helper, which has no crew of its own." }) {}
export class LogUnreadable extends Domain.Rejection("LogUnreadable", { message: Schema.String }, { httpApiStatus: 409, description: "The file of this conversation can't be read." }) {}

/** Before a person changes a crew: its thread leads a conversation, and the model knows its crew, also when the
 * conversation is from before there was one. */
export class OfConversation extends RpcMiddleware.Service<OfConversation>()("AdeptusCode/OfConversation", { error: Schema.Union([NotOnServer, HelperHasNoCrew, LogUnreadable]) }) {}
