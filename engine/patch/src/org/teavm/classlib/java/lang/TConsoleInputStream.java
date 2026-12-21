/*
 * Part of webcompiler.online's Java app.
 * SPDX-License-Identifier: AGPL-3.0-or-later
 * Copyright (C) 2026 Tarun Choudhary
 *
 * Replacement for TeaVM's TConsoleInputStream, which throws EOFException on
 * every read. This one asks the host for one byte at a time through the
 * teavmConsole import module, so System.in pauses the program and reads the
 * line the visitor types. The host returns -1 for end of input.
 */
package org.teavm.classlib.java.lang;

import java.io.IOException;
import org.teavm.classlib.java.io.TInputStream;
import org.teavm.interop.Import;

public class TConsoleInputStream extends TInputStream {
    @Import(name = "readByte", module = "teavmConsole")
    private static native int readByte();

    @Override
    public int read() throws IOException {
        int b = readByte();
        return b < 0 ? -1 : b & 0xFF;
    }

    @Override
    public int read(byte[] b, int off, int len) throws IOException {
        if (b == null) {
            throw new NullPointerException("buffer");
        }
        if (off < 0 || len < 0 || off + len > b.length) {
            throw new IndexOutOfBoundsException();
        }
        if (len == 0) {
            return 0;
        }
        int first = readByte();
        if (first < 0) {
            return -1;
        }
        b[off] = (byte) first;
        int count = 1;
        while (count < len) {
            int next = readByte();
            if (next < 0) {
                break;
            }
            b[off + count] = (byte) next;
            count++;
        }
        return count;
    }

    @Override
    public int available() throws IOException {
        return 0;
    }
}
