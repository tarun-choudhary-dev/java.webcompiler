/*
 * Part of webcompiler.online's Java app.
 * SPDX-License-Identifier: AGPL-3.0-or-later
 * Copyright (C) 2026 Tarun Choudhary
 *
 * java.util.InputMismatchException is missing from the TeaVM class library and
 * from the javac SDK archive this app ships, so the app supplies it. The same
 * source is compiled twice: once as java.util.InputMismatchException for javac,
 * once as org.teavm.classlib.java.util.TInputMismatchException for TeaVM.
 */
package java.util;

public class InputMismatchException extends NoSuchElementException {
    private static final long serialVersionUID = 1L;

    public InputMismatchException() {
        super();
    }

    public InputMismatchException(String s) {
        super(s);
    }
}
