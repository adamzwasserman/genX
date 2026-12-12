require('../../src/domx-bridge.js');

test('walks each added subtree once and preserves record order for matching subscribers', () => {
    let dispatch;
    const previousDomx = window.domx;
    window.domx = { on(callback) {
        dispatch = callback;
        return () => { dispatch = undefined; };
    } };
    const callbacks = {
        fmtx: jest.fn(),
        bindx: jest.fn(),
        attributesOnly: jest.fn(),
        all: jest.fn()
    };
    const bridge = window.domxBridge;
    const stops = [
        bridge.subscribe('fmtx', callbacks.fmtx, { attributeFilter: ['fx-', 'fx-format'] }),
        bridge.subscribe('bindx', callbacks.bindx, { attributeFilter: ['bx-'] }),
        bridge.subscribe('attributesOnly', callbacks.attributesOnly, { attributeFilter: ['fx-'], childList: false }),
        bridge.subscribe('all', callbacks.all)
    ];
    try {
        const wrapper = document.createElement('section');
        wrapper.innerHTML = '<div><span fx-format="number" bx-bind="price"></span></div>';
        const scan = jest.spyOn(wrapper, 'querySelectorAll');
        const insertion = { type: 'childList', addedNodes: [wrapper] };
        const attribute = { type: 'attributes', attributeName: 'fx-value' };
        const text = { type: 'characterData' };
        dispatch([insertion, attribute, text]);

        expect(scan).toHaveBeenCalledTimes(1);
        expect(callbacks.fmtx).toHaveBeenCalledWith([insertion, attribute, text]);
        expect(callbacks.bindx).toHaveBeenCalledWith([insertion, text]);
        expect(callbacks.attributesOnly).toHaveBeenCalledWith([attribute, text]);
        expect(callbacks.all).toHaveBeenCalledWith([insertion, attribute, text]);

        stops[0]();
        callbacks.fmtx.mockClear();
        dispatch([insertion]);
        expect(callbacks.fmtx).not.toHaveBeenCalled();
        expect(callbacks.bindx).toHaveBeenLastCalledWith([insertion]);
    } finally {
        stops.forEach(stop => stop());
        window.domx = previousDomx;
    }
});
