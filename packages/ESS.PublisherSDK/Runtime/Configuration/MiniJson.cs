using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;

namespace ESS.PublisherSDK.Configuration
{
    /// <summary>
    /// Minimal RFC 8259 JSON parser and deterministic serializer usable in Unity 6 and .NET.
    /// </summary>
    public static class MiniJson
    {
        public static object Deserialize(string json)
        {
            if (string.IsNullOrEmpty(json))
            {
                return null;
            }
            return Parser.Parse(json);
        }

        public static string Serialize(object obj)
        {
            var sb = new StringBuilder();
            SerializeValue(obj, sb);
            return sb.ToString();
        }

        private static void SerializeValue(object value, StringBuilder sb)
        {
            if (value == null)
            {
                sb.Append("null");
                return;
            }

            if (value is string s)
            {
                SerializeString(s, sb);
                return;
            }

            if (value is bool b)
            {
                sb.Append(b ? "true" : "false");
                return;
            }

            if (value is IDictionary dict)
            {
                sb.Append('{');
                bool first = true;
                foreach (object key in dict.Keys)
                {
                    if (!first) sb.Append(',');
                    SerializeString(key.ToString(), sb);
                    sb.Append(':');
                    SerializeValue(dict[key], sb);
                    first = false;
                }
                sb.Append('}');
                return;
            }

            if (value is IList list)
            {
                sb.Append('[');
                for (int i = 0; i < list.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    SerializeValue(list[i], sb);
                }
                sb.Append(']');
                return;
            }

            if (value is IFormattable fmt)
            {
                sb.Append(fmt.ToString(null, CultureInfo.InvariantCulture));
                return;
            }

            SerializeString(value.ToString(), sb);
        }

        private static void SerializeString(string str, StringBuilder sb)
        {
            sb.Append('"');
            foreach (char c in str)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < ' ')
                        {
                            sb.Append("\\u");
                            sb.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            sb.Append('"');
        }

        private sealed class Parser : IDisposable
        {
            private StringReader _reader;

            private Parser(string json)
            {
                _reader = new StringReader(json);
            }

            public static object Parse(string json)
            {
                using (var instance = new Parser(json))
                {
                    return instance.ParseValue();
                }
            }

            public void Dispose()
            {
                _reader?.Dispose();
                _reader = null;
            }

            private enum Token
            {
                None,
                CurlyOpen,
                CurlyClose,
                SquareOpen,
                SquareClose,
                Colon,
                Comma,
                String,
                Number,
                True,
                False,
                Null
            }

            private Token NextToken
            {
                get
                {
                    EatWhitespace();
                    int peek = _reader.Peek();
                    if (peek == -1) return Token.None;
                    char c = (char)peek;
                    switch (c)
                    {
                        case '{': return Token.CurlyOpen;
                        case '}': return Token.CurlyClose;
                        case '[': return Token.SquareOpen;
                        case ']': return Token.SquareClose;
                        case ',': return Token.Comma;
                        case ':': return Token.Colon;
                        case '"': return Token.String;
                        case '0':
                        case '1':
                        case '2':
                        case '3':
                        case '4':
                        case '5':
                        case '6':
                        case '7':
                        case '8':
                        case '9':
                        case '-':
                            return Token.Number;
                        default:
                            string word = NextWord;
                            switch (word)
                            {
                                case "false": return Token.False;
                                case "true": return Token.True;
                                case "null": return Token.Null;
                                default: return Token.None;
                            }
                    }
                }
            }

            private void EatWhitespace()
            {
                while (_reader.Peek() != -1 && char.IsWhiteSpace((char)_reader.Peek()))
                {
                    _reader.Read();
                }
            }

            private string NextWord
            {
                get
                {
                    var sb = new StringBuilder();
                    while (_reader.Peek() != -1)
                    {
                        char c = (char)_reader.Peek();
                        if ("{}[],:\"\t\n\r ".IndexOf(c) != -1) break;
                        sb.Append((char)_reader.Read());
                    }
                    return sb.ToString();
                }
            }

            private object ParseValue()
            {
                return ParseByToken(NextToken);
            }

            private object ParseByToken(Token token)
            {
                switch (token)
                {
                    case Token.CurlyOpen: return ParseObject();
                    case Token.SquareOpen: return ParseArray();
                    case Token.String: return ParseString();
                    case Token.Number: return ParseNumber();
                    case Token.True: return true;
                    case Token.False: return false;
                    case Token.Null: return null;
                    default: throw new FormatException("Invalid JSON token encountered.");
                }
            }

            private Dictionary<string, object> ParseObject()
            {
                var table = new Dictionary<string, object>();
                _reader.Read(); // {

                while (true)
                {
                    switch (NextToken)
                    {
                        case Token.None:
                            throw new FormatException("Unterminated JSON object.");
                        case Token.Comma:
                            _reader.Read();
                            continue;
                        case Token.CurlyClose:
                            _reader.Read();
                            return table;
                        default:
                            string name = ParseString();
                            if (NextToken != Token.Colon)
                            {
                                throw new FormatException("Expected ':' after JSON key.");
                            }
                            _reader.Read();
                            table[name] = ParseValue();
                            break;
                    }
                }
            }

            private List<object> ParseArray()
            {
                var array = new List<object>();
                _reader.Read(); // [

                bool parsing = true;
                while (parsing)
                {
                    Token token = NextToken;
                    switch (token)
                    {
                        case Token.None:
                            throw new FormatException("Unterminated JSON array.");
                        case Token.Comma:
                            _reader.Read();
                            continue;
                        case Token.SquareClose:
                            _reader.Read();
                            parsing = false;
                            break;
                        default:
                            array.Add(ParseByToken(token));
                            break;
                    }
                }
                return array;
            }

            private string ParseString()
            {
                var sb = new StringBuilder();
                _reader.Read(); // "

                while (_reader.Peek() != -1)
                {
                    char c = (char)_reader.Read();
                    if (c == '"') return sb.ToString();
                    if (c == '\\')
                    {
                        if (_reader.Peek() == -1) break;
                        char esc = (char)_reader.Read();
                        switch (esc)
                        {
                            case '"': sb.Append('"'); break;
                            case '\\': sb.Append('\\'); break;
                            case '/': sb.Append('/'); break;
                            case 'b': sb.Append('\b'); break;
                            case 'f': sb.Append('\f'); break;
                            case 'n': sb.Append('\n'); break;
                            case 'r': sb.Append('\r'); break;
                            case 't': sb.Append('\t'); break;
                            case 'u':
                                var hex = new char[4];
                                for (int i = 0; i < 4; i++)
                                {
                                    int r = _reader.Read();
                                    if (r == -1) throw new FormatException("Invalid unicode escape.");
                                    hex[i] = (char)r;
                                }
                                sb.Append((char)Convert.ToInt32(new string(hex), 16));
                                break;
                        }
                    }
                    else
                    {
                        sb.Append(c);
                    }
                }
                throw new FormatException("Unterminated JSON string.");
            }

            private object ParseNumber()
            {
                string number = NextWord;
                if (number.IndexOf('.') != -1 || number.IndexOf('e') != -1 || number.IndexOf('E') != -1)
                {
                    if (double.TryParse(number, NumberStyles.Float, CultureInfo.InvariantCulture, out double d))
                    {
                        return d;
                    }
                }
                else if (long.TryParse(number, NumberStyles.Integer, CultureInfo.InvariantCulture, out long l))
                {
                    return l;
                }
                throw new FormatException($"Invalid JSON number: {number}");
            }
        }
    }
}
