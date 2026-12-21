/*
 * Part of webcompiler.online's Java app.
 * SPDX-License-Identifier: AGPL-3.0-or-later
 * Copyright (C) 2026 Tarun Choudhary
 *
 * java.util.Scanner is missing from the TeaVM class library and from the javac
 * SDK archive this app ships, so the app supplies it. The same source is
 * compiled twice: once as java.util.Scanner for javac, once as
 * org.teavm.classlib.java.util.TScanner for TeaVM.
 *
 * Scope: the constructors and methods a browser playground actually uses.
 * Tokens are separated by whitespace; useDelimiter, findInLine, locale aware
 * numbers and radix arguments are not implemented.
 */
package java.util;

import java.io.IOException;
import java.io.InputStream;

public class Scanner {
    private final InputStream in;
    private final StringBuilder chars = new StringBuilder();
    private int pos;
    private boolean eof;
    private boolean closed;

    public Scanner(InputStream in) {
        if (in == null) {
            throw new NullPointerException("source");
        }
        this.in = in;
    }

    public Scanner(InputStream in, String charsetName) {
        this(in);
    }

    public Scanner(String text) {
        this.in = null;
        this.chars.append(text);
    }

    public void close() {
        closed = true;
        if (in != null) {
            try {
                in.close();
            } catch (IOException ignored) {
                // a closed stream has nothing left to report
            }
        }
    }

    public IOException ioException() {
        return null;
    }

    private int readByte() {
        if (in == null || eof) {
            return -1;
        }
        try {
            int b = in.read();
            if (b < 0) {
                eof = true;
            }
            return b;
        } catch (IOException e) {
            eof = true;
            return -1;
        }
    }

    /* One UTF-8 code point from the stream, or -1 at end of input. */
    private int decode() {
        int b0 = readByte();
        if (b0 < 0) {
            return -1;
        }
        if (b0 < 0x80) {
            return b0;
        }
        int extra;
        int cp;
        if ((b0 & 0xE0) == 0xC0) {
            extra = 1;
            cp = b0 & 0x1F;
        } else if ((b0 & 0xF0) == 0xE0) {
            extra = 2;
            cp = b0 & 0x0F;
        } else if ((b0 & 0xF8) == 0xF0) {
            extra = 3;
            cp = b0 & 0x07;
        } else {
            return 0xFFFD;
        }
        for (int i = 0; i < extra; i++) {
            int b = readByte();
            if (b < 0 || (b & 0xC0) != 0x80) {
                return 0xFFFD;
            }
            cp = (cp << 6) | (b & 0x3F);
        }
        return cp;
    }

    private void fill() {
        int cp = decode();
        if (cp < 0) {
            return;
        }
        if (cp > 0xFFFF) {
            int v = cp - 0x10000;
            chars.append((char) (0xD800 + (v >> 10)));
            chars.append((char) (0xDC00 + (v & 0x3FF)));
        } else {
            chars.append((char) cp);
        }
    }

    private int peek() {
        if (pos >= chars.length()) {
            fill();
            if (pos >= chars.length()) {
                return -1;
            }
        }
        return chars.charAt(pos);
    }

    private int take() {
        int c = peek();
        if (c >= 0) {
            pos++;
        }
        return c;
    }

    private void skipWhitespace() {
        int c = peek();
        while (c >= 0 && isSpace(c)) {
            take();
            c = peek();
        }
    }

    private static boolean isSpace(int c) {
        return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == 0x0B
                || c == 0x85 || c == 0xA0 || Character.isWhitespace((char) c);
    }

    public boolean hasNext() {
        skipWhitespace();
        return peek() >= 0;
    }

    public String next() {
        skipWhitespace();
        if (peek() < 0) {
            throw new NoSuchElementException("no more tokens");
        }
        StringBuilder token = new StringBuilder();
        int c = peek();
        while (c >= 0 && !isSpace(c)) {
            token.append((char) take());
            c = peek();
        }
        return token.toString();
    }

    public String nextLine() {
        if (closed) {
            throw new IllegalStateException("Scanner closed");
        }
        StringBuilder line = new StringBuilder();
        int c = peek();
        if (c < 0) {
            throw new NoSuchElementException("no more lines");
        }
        while (c >= 0 && c != '\n') {
            line.append((char) take());
            c = peek();
        }
        if (c == '\n') {
            take();
        }
        int end = line.length();
        if (end > 0 && line.charAt(end - 1) == '\r') {
            line.setLength(end - 1);
        }
        return line.toString();
    }

    public boolean hasNextLine() {
        return peek() >= 0;
    }

    public int nextInt() {
        return Integer.parseInt(numberToken());
    }

    public long nextLong() {
        return Long.parseLong(numberToken());
    }

    public short nextShort() {
        return Short.parseShort(numberToken());
    }

    public byte nextByte() {
        return Byte.parseByte(numberToken());
    }

    public double nextDouble() {
        return Double.parseDouble(numberToken());
    }

    public float nextFloat() {
        return Float.parseFloat(numberToken());
    }

    public boolean nextBoolean() {
        String token = next();
        if (token.equalsIgnoreCase("true")) {
            return true;
        }
        if (token.equalsIgnoreCase("false")) {
            return false;
        }
        throw new InputMismatchException("not a boolean: " + token);
    }

    private String numberToken() {
        String token = next();
        if (!looksNumeric(token)) {
            throw new InputMismatchException("not a number: " + token);
        }
        return token;
    }

    private static boolean looksNumeric(String token) {
        if (token.isEmpty()) {
            return false;
        }
        for (int i = 0; i < token.length(); i++) {
            char c = token.charAt(i);
            boolean ok = (c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E'
                    || c == 'x' || c == 'X' || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    public boolean hasNextInt() {
        return hasNextTokenThatParses(0);
    }

    public boolean hasNextLong() {
        return hasNextTokenThatParses(1);
    }

    public boolean hasNextDouble() {
        return hasNextTokenThatParses(2);
    }

    public boolean hasNextBoolean() {
        int saved = pos;
        boolean ok;
        try {
            String token = next();
            ok = token.equalsIgnoreCase("true") || token.equalsIgnoreCase("false");
        } catch (NoSuchElementException e) {
            ok = false;
        }
        pos = saved;
        return ok;
    }

    private boolean hasNextTokenThatParses(int kind) {
        int saved = pos;
        boolean ok;
        try {
            String token = next();
            if (!looksNumeric(token)) {
                ok = false;
            } else {
                try {
                    if (kind == 0) {
                        Integer.parseInt(token);
                    } else if (kind == 1) {
                        Long.parseLong(token);
                    } else {
                        Double.parseDouble(token);
                    }
                    ok = true;
                } catch (NumberFormatException e) {
                    ok = false;
                }
            }
        } catch (NoSuchElementException e) {
            ok = false;
        }
        pos = saved;
        return ok;
    }
}
