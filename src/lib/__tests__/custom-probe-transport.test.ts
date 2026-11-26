/**
 * A transport failure during the custom-node capability probe must surface as a
 * connection failure, never read as "not a compatible runtime": on a slow mobile link
 * a timed-out probe step used to flip capability flags to false and the switch then
 * blamed the runtime. A real capability absence (a plain error) still stays a flag.
 */
import {
    ChainConnectionError,
    RpcTimeoutError,
    SocketClosedError,
    rethrowProbeTransportFailure,
} from '../subtensor-ws-client';

describe('the capability probe and transport failures', () => {
    it('rethrows a timeout as a connection failure with a sentence, not a method name', () => {
        expect(() => rethrowProbeTransportFailure(new RpcTimeoutError('state_call'))).toThrow(
            ChainConnectionError
        );
        expect(() => rethrowProbeTransportFailure(new RpcTimeoutError('state_call'))).toThrow(
            'answered too slowly'
        );
    });

    it('rethrows a closed socket as itself', () => {
        expect(() => rethrowProbeTransportFailure(new SocketClosedError('closed'))).toThrow(
            SocketClosedError
        );
    });

    it('lets a capability absence stay a flag', () => {
        expect(() => rethrowProbeTransportFailure(new Error('no such runtime api'))).not.toThrow();
        expect(() => rethrowProbeTransportFailure('string refusal')).not.toThrow();
    });
});
